#!/usr/bin/env python3
"""Build a guarded scratch overlay and compose its audited registry runtime."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile

import deploy
from registry_layer_rebase import (OCI_MANIFEST, Registry, checked_reference, compose_rebase, encoded)


def source_paths(role, linked_context, context_hashes):
    app = deploy.ROLES[role][0]
    paths = {}
    for original, digest in context_hashes.items():
        relative = PurePosixPath(original)
        if relative.is_absolute() or ".." in relative.parts or relative.as_posix() != original:
            raise ValueError("linked context path escapes its approved role")
        mode = 0o644
        if original.startswith(role + "/dist/") and role in deploy.WEB_ROLES:
            target = "usr/share/nginx/qualified-reader/" + original.removeprefix(role + "/dist/")
        elif role in deploy.WEB_ROLES and original.startswith(role + "-config/"):
            destinations = {
                "nginx.conf": "etc/nginx/conf.d/default.conf",
                "nginx-isolation-headers.inc": "etc/nginx/rockdev-isolation-headers.inc",
                "explorer-provider.nginx.conf": "etc/nginx/conf.d/explorer-provider.conf",
            }
            target = destinations[relative.name]
            mode = 0o444
        elif role not in deploy.WEB_ROLES and original.startswith(role + "/"):
            target = "app/" + original.removeprefix(role + "/")
            if target == "app/services/drawpile-export-worker/dist/native-verifier-cli.js":
                mode = 0o555
        else:
            continue
        path = linked_context / original
        metadata = path.lstat()
        deploy.require(stat.S_ISREG(metadata.st_mode) and target not in paths, "linked context runtime path is ambiguous")
        paths[target] = {"source": original, "bytes": metadata.st_size, "mode": mode, "sha256": digest}
    deploy.require(bool(paths) and (role not in deploy.WEB_ROLES or
                   "usr/share/nginx/qualified-reader/index.html" in paths and "etc/nginx/conf.d/default.conf" in paths),
                   "linked role is missing its expected runtime payload")
    return paths


def launch_receipt(directory, role, tag, sha):
    launch = directory / (role + ".build-launch.json")
    value = deploy.json_file(launch, sha)
    deploy.require(value["role"] == role and value["tag"] == tag, "prior interrupted launch identity differs")
    pid = value["processId"]
    deploy.require(type(pid) is int and pid > 1, "invalid interrupted build PID")
    try:
        # Only the PID recorded for this exact task may be inspected.
        live = Path(f"/proc/{pid}/cmdline").read_bytes()
        deploy.require(tag.encode() not in live, "interrupted build client is still active")
    except FileNotFoundError:
        pass
    return {"role": role, "sha256": sha, "path": str(launch), "pid": pid, "tag": tag}


def prior_receipts(original, linked_root, linked, rockdb_launch):
    drawpile = linked["priorAttempts"]["rockdev-drawpile-revision"]
    deploy.require(drawpile["registryStatus"] == 404, "original Drawpile tag lacked authenticated absence")
    return [
        launch_receipt(original, "rockdev-drawpile-revision",
                       linked["tags"]["rockdev-drawpile-revision"], drawpile["launchSha256"]),
        launch_receipt(linked_root, "rockdb-web", linked["tags"]["rockdb-web"], rockdb_launch),
    ]


def fresh_unlaunched(original, linked_root, old, linked):
    """No obsolete plan or fabricated failed launch can admit a fresh rebase."""
    deploy.require(linked["priorAttempts"] == {}, "fresh registry assembly cannot reuse prior interruptions")
    deploy.require(set(linked["tags"]) == set(deploy.LINKED_ROLES) and
                   set(linked["bases"]) == set(deploy.LINKED_ROLES), "fresh role roster differs")
    for role in deploy.LINKED_ROLES:
        for key in ("bases", "tags", "overlays"):
            deploy.require(linked[key][role] == old[key][role], "fresh role differs from original plan: " + role)
        for directory in (original, linked_root):
            for suffix in (".build-intent.json", ".build-launch.json", ".metadata.json"):
                candidate = directory / (role + suffix)
                deploy.require(not candidate.exists() and not candidate.is_symlink(),
                               "fresh role has a prior original or linked launch: " + role)


def fresh_first_use(original, linked_root, old, linked, *, offline):
    deploy.require(not offline, "fresh registry assembly requires live authenticated first-use proof")
    fresh_unlaunched(original, linked_root, old, linked)
    proofs = {}
    for role in deploy.LINKED_ROLES:
        base, target = linked["bases"][role], linked["tags"][role]
        deploy.require(deploy.registry_head(base) == (200, base.rsplit("@", 1)[1]),
                       "fresh signed parent registry digest unavailable: " + role)
        deploy.require(deploy.registry_head(target) == (404, None),
                       "fresh target tag is not authentically absent: " + role)
        proofs[role] = {"base": base, "baseStatus": 200, "target": target, "targetStatus": 404}
    # Recheck no launch appeared during the bounded registry reads.
    fresh_unlaunched(original, linked_root, old, linked)
    return {"format": "rocksuite.registry-reader-first-use.v1", "roles": proofs}


def fresh_active_parent(linked):
    parent = deploy.match(deploy.DIGEST, linked["activeReleaseSha256"], "invalid fresh signed parent digest")
    expected = deploy.CONFIG / "release-sets" / parent / "release.json"
    deploy.require((deploy.CONFIG / "enabled-release-set.json").resolve(strict=True) == expected,
                   "fresh signed parent changed")
    release = deploy.json_file(expected, parent)
    for role in deploy.LINKED_ROLES:
        app, _, key, _ = deploy.ROLES[role]
        service = next(item for item in release["services"] if item["name"] == app)
        current = next(item["reference"] for item in service["images"] if item["name"] == key)
        deploy.require(current == linked["bases"][role], "fresh signed parent role changed: " + role)


def verify_fresh_first_use(original, linked_root, old, linked, proof):
    fresh_unlaunched(original, linked_root, old, linked)
    expected = {"format": "rocksuite.registry-reader-first-use.v1", "roles": {
        role: {"base": linked["bases"][role], "baseStatus": 200, "target": linked["tags"][role], "targetStatus": 404}
        for role in deploy.LINKED_ROLES}}
    deploy.require(proof == expected, "fresh registry first-use receipt differs from approved role identities")


def retained(plan):
    original = deploy.absolute(plan["parentPlanRoot"])
    linked_root = deploy.absolute(plan["linkedPlanRoot"])
    source_plan = deploy.json_file(original / "build-plan.json", plan["parentPlanSha256"])
    linked = deploy.json_file(linked_root / "build-plan.json", plan["linkedPlanSha256"])
    deploy.verify_plan_browser(source_plan)
    deploy.verify_plan_browser(linked)
    deploy.verify_plan_browser(plan)
    deploy.require(source_plan["browserQualification"] == linked["browserQualification"], "linked browser qualification changed")
    deploy.require(deploy.verify_completed(original, source_plan, linked["completedReceipt"]) ==
                   linked["completedImages"] == plan["completedImages"], "completed Catalog images changed")
    for key in ("bases", "tags", "overlays", "sources", "configs", "contextFiles", "nativeIntegrity",
                "nestedMapPbf", "packageSha256", "receiptSha256", "browserQualification"):
        deploy.require(plan[key] == linked[key], "rebased release differs from the accepted linked plan: " + key)
    if "freshFirstUse" in plan:
        deploy.require(plan["priorFailedLaunches"] == [], "fresh plan cannot carry interrupted launch authority")
        for key in ("activeReleaseSha256", "parentPlanRoot", "parentPlanSha256", "layoutSha256", "completedReceipt", "repos"):
            deploy.require(plan[key] == linked[key], "fresh signed parent or lineage changed: " + key)
        fresh_active_parent(linked)
        verify_fresh_first_use(original, linked_root, source_plan, linked, plan["freshFirstUse"])
    else:
        deploy.require(prior_receipts(original, linked_root, linked, plan["priorFailedLaunches"][1]["sha256"]) ==
                       plan["priorFailedLaunches"], "interrupted launch receipts changed")
    return linked_root, linked


def labels_for(role, linked):
    app = deploy.ROLES[role][0]
    source = linked["sources"][app]
    labels = {"org.opencontainers.image.source": f"https://github.com/Batestinha/{app}",
              "org.opencontainers.image.revision": source["commit"], "de.topomare.source.tree": source["tree"],
              "de.topomare.rockexplorer.package.sha256": linked["packageSha256"],
              "de.topomare.reader-overlay.sha256": linked["overlays"][role]["sha256"],
              "de.topomare.reader-overlay.base": linked["bases"][role]}
    if app == "rockdev":
        labels["de.topomare.rockdev.source-tree"] = source["tree"]
    if role in deploy.WEB_ROLES:
        labels["de.topomare.reader-overlay.config-sha256"] = linked["configs"][role]["nginxSha256"]
    if role == "rockdev-web":
        match = [value.split("=", 1)[1] for value in linked["commands"][role] if value.startswith("VITE_ROCKDEV_MERGIN_URL=")]
        deploy.require(len(match) == 1, "pending RockDev manifest must identify its public Mergin setting")
        labels.update({"de.topomare.rockdev.frontend.drawpile-modal-enabled": "true",
                       "de.topomare.rockdev.frontend.shared-approaches-enabled": "true",
                       "de.topomare.rockdev.frontend.mergin-url": match[0]})
    return labels


def scratch_dockerfile(role):
    return f"FROM scratch AS {role}\nCOPY --link --chown=0:0 layer/ /\n".encode()


def role_spec(role, linked_root, linked):
    paths = source_paths(role, linked_root / "context", linked["contextFiles"])
    labels = labels_for(role, linked)
    # The tag addresses this precise role filesystem, modes, build recipe and platform.
    identity = hashlib.sha256(encoded({"role": role, "paths": paths, "platform": "linux/amd64",
                                       "dockerfileSha256": hashlib.sha256(scratch_dockerfile(role)).hexdigest(),
                                       "artifactLabels": labels})).hexdigest()
    repository, _ = checked_reference(linked["tags"][role])
    return {"paths": paths, "labels": labels, "scratchTag": f"169.254.74.1:5055/{repository}:reader-layer-{identity}",
            "scratchLabels": {"de.topomare.reader-layer.identity": identity, "de.topomare.reader-layer.role": role}}


def prepare(args):
    linked_root, out = deploy.absolute(args.linked), deploy.absolute(args.output)
    linked = deploy.json_file(linked_root / "build-plan.json", args.approve_linked)
    original = deploy.absolute(linked["parentPlanRoot"])
    old = deploy.json_file(original / "build-plan.json", linked["parentPlanSha256"])
    deploy.verify_plan_browser(old)
    deploy.verify_plan_browser(linked)
    deploy.require(old["browserQualification"] == linked["browserQualification"], "linked browser qualification changed")
    deploy.require(set(linked["commands"]) == set(deploy.LINKED_ROLES) and
                   deploy.verify_completed(original, old, linked["completedReceipt"]) == linked["completedImages"],
                   "linked plan no longer preserves the completed Catalog images")
    if not args.offline:
        deploy.guard()
        expected = deploy.CONFIG / "release-sets" / linked["activeReleaseSha256"] / "release.json"
        deploy.require((deploy.CONFIG / "enabled-release-set.json").resolve(strict=True) == expected,
                       "active signed release moved")
        deploy.checked(expected, linked["activeReleaseSha256"])
    deploy.verify_context(linked_root / "context", linked["contextFiles"])
    fresh = getattr(args, "fresh", False)
    deploy.require(not fresh or not args.approve_interrupted_web, "fresh and interrupted modes are separate")
    if fresh:
        deploy.require(not args.offline, "fresh registry assembly requires live authenticated first-use proof")
        fresh_active_parent(linked)
        first_use = fresh_first_use(original, linked_root, old, linked, offline=args.offline)
        receipts = []
    else:
        first_use = None
        receipts = prior_receipts(original, linked_root, linked, args.approve_interrupted_web)
    deploy.require(not out.exists(), "rebased role directory already exists")
    plan = {key: linked[key] for key in ("sources", "receiptSha256", "packageSha256", "repos", "browserQualification", "bases", "tags", "overlays",
            "configs", "contextFiles", "activeReleaseSha256", "parentPlanRoot", "parentPlanSha256", "layoutSha256",
            "completedReceipt", "completedImages", "nativeIntegrity", "nestedMapPbf")}
    plan.update(linkedPlanRoot=str(linked_root), linkedPlanSha256=args.approve_linked, priorFailedLaunches=receipts,
                commands={}, format="rocksuite.registry-rebased-readers.v1")
    if first_use is not None:
        plan["freshFirstUse"] = first_use
    roles = {role: role_spec(role, linked_root, linked) for role in deploy.LINKED_ROLES}
    out.mkdir(mode=0o700)
    deploy.write_json(out / "build-plan.json", plan)
    for role, record in roles.items():
        deploy.write_json(out / (role + ".scratch-plan.json"), record)
    print(json.dumps({"planSha256": hashlib.sha256(deploy.checked(out / "build-plan.json")).hexdigest(),
                      "roles": {role: {"tag": value["scratchTag"],
                                        "context": str(out / (role + "-scratch")),
                                        "scratchPlanSha256": hashlib.sha256(deploy.checked(out / (role + ".scratch-plan.json"))).hexdigest()}
                                for role, value in roles.items()}}))


def copy_layer(linked_root, scratch, role, paths):
    (scratch / "Dockerfile").write_bytes(scratch_dockerfile(role))
    layer = scratch / "layer"
    layer.mkdir(mode=0o755)
    for target, entry in sorted(paths.items()):
        source = linked_root / "context" / entry["source"]
        data, initial = deploy.file_open(source, 128 * 1024 * 1024) if entry["bytes"] > 0 else (None, None)
        output = layer / target
        output.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        hasher = hashlib.sha256()
        with output.open("xb") as sink:
            if data is not None:
                with data:
                    deploy.require(initial.st_size == entry["bytes"], "linked file size changed")
                    while chunk := data.read(512 * 1024):
                        hasher.update(chunk)
                        sink.write(chunk)
                    deploy.stable_file(data, initial)
            else:
                stat_result = source.lstat()
                deploy.require(stat.S_ISREG(stat_result.st_mode) and stat_result.st_size == 0,
                               "linked empty file changed")
        deploy.require(hasher.hexdigest() == entry["sha256"], "linked runtime bytes changed")
        output.chmod(entry["mode"])
        os.utime(output, (0, 0))
    for directory in layer.rglob("*"):
        if directory.is_dir():
            directory.chmod(0o755)
            os.utime(directory, (0, 0))
    os.utime(layer, (0, 0))


def stock_guard_parent(args):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "_construct", "--plan", args.plan,
               "--approve", args.approve, "--role", args.role, "--approve-scratch", args.approve_scratch]
    parent = os.getppid()
    cmdline = Path(f"/proc/{parent}/cmdline").read_bytes().split(b"\0")
    encoded = [token.encode() for token in command]
    deploy.require(b"run-admitted" in cmdline and cmdline[-len(encoded)-1:-1] == encoded,
                   "image composition must run under the installed guarded build")
    parent_status = Path(f"/proc/{parent}/status").read_text()
    lock_parent = int(re.search(r"^PPid:\s+(\d+)$", parent_status, re.MULTILINE)[1])
    flock = Path(f"/proc/{lock_parent}/cmdline").read_bytes().split(b"\0")
    deploy.require(Path(os.fsdecode(flock[0])).name == "flock" and
                   b"/run/lock/topomare-docker-storage.lock" in flock, "guarded build storage lock was not held")


def packaging_pressure():
    deploy.guard()
    pressure = deploy.json_file(deploy.PRESSURE)
    paths = [Path("/proc/pressure/io")] + [
        Path("/sys/fs/cgroup/topomare.slice") / f"topomare-{app}.slice" / "io.pressure"
        for app in ("rockdb", "rockdev", "rockingest")
    ]
    samples = [float(re.search(r"^full avg10=([0-9.]+)", filename.read_text(), re.MULTILINE)[1])
               for filename in paths]
    deploy.require(max(*samples, pressure["ioFullAvg10"], pressure["hostIoFullAvg10"]) <= 8,
                   "registry composition stopped on host or protected full pressure")


def scratch_build(root, role, linked_root, spec):
    scratch = root / (role + "-scratch")
    intent = root / (role + ".scratch-init.json")
    earlier = intent.exists()
    deploy.write_json(intent, {"role": role, "tag": spec["scratchTag"]}, reuse=True)
    if scratch.exists():
        deploy.require(earlier and scratch.is_dir() and not scratch.is_symlink(), "scratch staging is not an owned directory")
        shutil.rmtree(scratch)
    scratch.mkdir(mode=0o700)
    try:
        copy_layer(linked_root, scratch, role, spec["paths"])
        packaging_pressure()
        metadata = root / (role + ".scratch-buildkit.json")
        deploy.require(not metadata.exists(), "scratch build already returned metadata but its tag is unavailable")
        command = ["docker", "buildx", "build", "--builder", "topomare-guarded", "--platform", "linux/amd64",
                   "--progress", "plain", "--provenance=false", "--sbom=false", "--target", role, "--tag", spec["scratchTag"],
                   "--output", "type=image,push=true,oci-mediatypes=true,compression=gzip",
                   "--metadata-file", str(metadata), "--build-arg", "SOURCE_DATE_EPOCH=0"]
        for label, value in spec["scratchLabels"].items():
            command.extend(["--label", label + "=" + value])
        deploy.require(subprocess.run(command + [str(scratch)], check=False).returncode == 0, "guarded scratch build failed")
        return deploy.json_file(metadata)["containerimage.digest"]
    finally:
        shutil.rmtree(scratch)


def construct(args):
    stock_guard_parent(args)
    root = deploy.absolute(args.plan)
    plan = deploy.json_file(root / "build-plan.json", args.approve)
    deploy.require(plan["format"] == "rocksuite.registry-rebased-readers.v1", "unknown rebased release plan")
    linked_root, linked = retained(plan)
    spec = deploy.json_file(root / (args.role + ".scratch-plan.json"), args.approve_scratch)
    deploy.require(spec == role_spec(args.role, linked_root, linked), "scratch specification differs from approved runtime paths")
    registry = Registry()
    try:
        repo, scratch_name = checked_reference(spec["scratchTag"])
        _, final_name = checked_reference(plan["tags"][args.role])
        existing_scratch = registry.head_manifest(repo, scratch_name)
        if existing_scratch is None:
            deploy.require(registry.head_manifest(repo, final_name) is None,
                           "a candidate already exists without the matching verified scratch image")
            expect = scratch_build(root, args.role, linked_root, spec)
            deploy.require(registry.head_manifest(repo, scratch_name) == expect, "scratch tag differs from BuildKit output")
        packaging_pressure()
        proof = compose_rebase(registry, base=plan["bases"][args.role], scratch_tag=spec["scratchTag"],
                               target=plan["tags"][args.role], scratch_labels=spec["scratchLabels"],
                               artifact_labels=spec["labels"], files=spec["paths"], admit=packaging_pressure)
        reused = proof.pop("reused")
        metadata = {**proof, "format": "rocksuite.registry-rebased-role.v1", "role": args.role,
                    "planSha256": args.approve, "scratchPlanSha256": args.approve_scratch}
        deploy.write_json(root / (args.role + ".metadata.json"), metadata, reuse=True)
        print(json.dumps({**metadata, "reused": reused}, sort_keys=True))
    finally:
        registry.close()


def run(args):
    root = deploy.absolute(args.plan)
    before = deploy.json_file(root / "build-plan.json", args.approve)
    deploy.require(before["format"] == "rocksuite.registry-rebased-readers.v1", "unknown rebased release plan")
    deploy.verify_plan_browser(before)
    deploy.checked(root / (args.role + ".scratch-plan.json"), args.approve_scratch)
    command = [deploy.GUARD, "run", "--profile", deploy.PROFILE, "--expected-growth-gib", "1",
               "--label", "Reader scratch and rebase " + args.role, "--",
               sys.executable, "-B", str(Path(__file__).resolve()), "_construct", "--plan", args.plan,
               "--approve", args.approve, "--role", args.role, "--approve-scratch", args.approve_scratch]
    deploy.require(subprocess.run(command, check=False).returncode == 0, "guarded reader packaging failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    p = modes.add_parser("prepare")
    for key in ("linked", "approve-linked", "output"):
        p.add_argument("--" + key, required=True)
    admission = p.add_mutually_exclusive_group(required=True)
    admission.add_argument("--approve-interrupted-web")
    admission.add_argument("--fresh", action="store_true")
    p.add_argument("--offline", action="store_true")
    for action in ("run", "_construct"):
        p = modes.add_parser(action)
        p.add_argument("--plan", required=True)
        p.add_argument("--approve", required=True)
        p.add_argument("--role", required=True, choices=deploy.LINKED_ROLES)
        p.add_argument("--approve-scratch", required=True)
    args = parser.parse_args()
    try:
        {"prepare": prepare, "run": run, "_construct": construct}[args.mode](args)
    except (ValueError, KeyError, TypeError, OSError, tarfile.TarError, http.client.HTTPException) as error:
        parser.exit(1, f"reader registry composition blocked: {error}\n")


if __name__ == "__main__":
    main()
