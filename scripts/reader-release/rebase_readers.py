#!/usr/bin/env python3
"""Build a guarded scratch overlay and compose its audited registry runtime."""
import argparse
import hashlib
import http.client
import io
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
from registry_layer_rebase import (OCI_MANIFEST, Registry, checked_reference, compose_rebase, encoded, MAX_OVERLAY)


def source_paths(role, linked_context, context_hashes, web_root="/usr/share/nginx/qualified-reader"):
    app = deploy.ROLES[role][0]
    paths = {}
    for original, digest in context_hashes.items():
        relative = PurePosixPath(original)
        if relative.is_absolute() or ".." in relative.parts or relative.as_posix() != original:
            raise ValueError("linked context path escapes its approved role")
        mode = 0o644
        if original.startswith(role + "/dist/") and role in deploy.WEB_ROLES:
            target = web_root.removeprefix("/") + "/" + original.removeprefix(role + "/dist/")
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
                   web_root.removeprefix("/") + "/index.html" in paths and "etc/nginx/conf.d/default.conf" in paths),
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


CONTEXT_RECIPE = "sealed-tar-stdin-v2"

def role_spec(role, linked_root, linked, *, legacy=False):
    paths = source_paths(role, linked_root / "context", linked["contextFiles"], deploy.isolated_web_root(linked, role) if role in deploy.WEB_ROLES else "/usr/share/nginx/qualified-reader")
    labels = labels_for(role, linked)
    # The tag addresses this precise role filesystem, modes, build recipe and platform.
    basis = {"role": role, "paths": paths, "platform": "linux/amd64",
             "dockerfileSha256": hashlib.sha256(scratch_dockerfile(role)).hexdigest(),
             "artifactLabels": labels}
    # A stable content-addressed tag must include the transport recipe; old
    # local filesystem sync could cache equal-size/epoch files across runs.
    if not legacy:
        basis["contextRecipe"] = CONTEXT_RECIPE
    identity = hashlib.sha256(encoded(basis)).hexdigest()
    repository, _ = checked_reference(linked["tags"][role])
    spec = {"paths": paths, "labels": labels, "scratchTag": f"169.254.74.1:5055/{repository}:reader-layer-{identity}",
            "scratchLabels": {"de.topomare.reader-layer.identity": identity, "de.topomare.reader-layer.role": role}}
    if not legacy:
        spec["contextRecipe"] = CONTEXT_RECIPE
    return spec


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
                                        "context": str(out / (role + "-scratch-v2")),
                                        "scratchPlanSha256": hashlib.sha256(deploy.checked(out / (role + ".scratch-plan.json"))).hexdigest()}
                                for role, value in roles.items()}}))


class ContextFile:
    def __init__(self, stream):
        self.stream, self.hash, self.count = stream, hashlib.sha256(), 0

    def read(self, length):
        data = self.stream.read(length)
        self.hash.update(data)
        self.count += len(data)
        return data


def scratch_context(linked_root, target, role, paths):
    """Send a deterministic tar by stdin, not a stat-deduplicated local tree."""
    total = sum(entry["bytes"] for entry in paths.values())
    deploy.require(0 < total <= MAX_OVERLAY and 0 < len(paths) <= 20_000,
                   "scratch context exceeds its approved file budget")
    names = set()
    directories = {"layer"}
    for path in paths:
        rel = PurePosixPath(path)
        deploy.require(rel.as_posix() == path and not rel.is_absolute() and ".." not in rel.parts and
                       not any(part.startswith(".wh.") for part in rel.parts), "unsafe scratch context path")
        name = "layer/" + path
        names.add(name)
        directories.update(parent.as_posix() for parent in PurePosixPath(name).parents if parent.as_posix() != ".")
    deploy.require(not names & directories, "scratch context paths conflict with a directory")
    # Each member is exact approved bytes, uid/gid, mode and normalized
    # timestamp. The actual streamed tar content, not metadata, is the input.
    with target.open("xb") as sink, tarfile.open(fileobj=sink, mode="w", format=tarfile.PAX_FORMAT) as archive:
        dockerfile = scratch_dockerfile(role)
        info = tarfile.TarInfo("Dockerfile")
        info.size, info.mode = len(dockerfile), 0o644
        archive.addfile(info, io.BytesIO(dockerfile))
        for directory in sorted(directories):
            info = tarfile.TarInfo(directory)
            info.type, info.mode = tarfile.DIRTYPE, 0o755
            archive.addfile(info)
        for name in sorted(names):
            entry = paths[name.removeprefix("layer/")]
            source = linked_root / "context" / entry["source"]
            info = tarfile.TarInfo(name)
            info.size, info.mode = entry["bytes"], entry["mode"]
            if entry["bytes"]:
                data, initial = deploy.file_open(source, 128 * 1024 * 1024)
                with data:
                    deploy.require(initial.st_size == entry["bytes"], "linked file size changed")
                    measured = ContextFile(data)
                    archive.addfile(info, measured)
                    deploy.stable_file(data, initial)
                    deploy.require(measured.count == entry["bytes"], "linked runtime length changed")
                    checksum = measured.hash.hexdigest()
            else:
                observed = source.lstat()
                deploy.require(stat.S_ISREG(observed.st_mode) and observed.st_size == 0,
                               "linked empty file changed")
                archive.addfile(info, io.BytesIO(b""))
                checksum = hashlib.sha256(b"").hexdigest()
            deploy.require(checksum == entry["sha256"], "linked runtime bytes changed")
    deploy.require(target.stat().st_size <= total + 12 * 1024 * 1024, "scratch context tar overhead exceeds bound")


def previous_failure(root, role, legacy, observed, proof):
    if observed is None:
        deploy.require(proof is None, "absent legacy scratch cannot have a failure proof")
        return
    deploy.require(isinstance(proof, dict) and set(proof) == {"path", "sha256"},
                   "retained scratch failure evidence required")
    path = deploy.absolute(proof["path"])
    deploy.require(path == root / (role + ".scratch-failure-proof.json"),
                   "scratch failure proof must be the retained role-specific evidence")
    value = deploy.json_file(path, proof["sha256"])
    member = value.get("member")
    expected = legacy["paths"].get(member)
    deploy.require(expected is not None and value.get("scratch") == observed and
                   value.get("tag") == legacy["scratchTag"] and value.get("finalTagDigest") is None and
                   (value.get("expectedSha256"), value.get("bytes"), value.get("mode")) ==
                   (expected["sha256"], expected["bytes"], expected["mode"]) and
                   isinstance(value.get("actualSha256"), str) and re.fullmatch(deploy.DIGEST, value["actualSha256"]) and
                   value["actualSha256"] != expected["sha256"],
                   "retained scratch failure is not the approved content mismatch")


def selected_spec(root, plan, linked_root, linked, args):
    """Resolve a separately approved transport amendment without editing v1."""
    expected = role_spec(args.role, linked_root, linked)
    if not getattr(args, "amended_scratch", False):
        spec = deploy.json_file(root / (args.role + ".scratch-plan.json"), args.approve_scratch)
        deploy.require(spec == expected, "scratch specification differs from approved runtime paths")
        return expected, None
    repair = deploy.json_file(root / (args.role + ".scratch-v2-plan.json"), args.approve_scratch)
    deploy.require(set(repair) == {"format", "planSha256", "role", "previousPlanSha256", "observedScratchManifest", "previousFailureProof", "spec"} and
                   repair["format"] == "rocksuite.registry-scratch-transport-amendment.v1" and repair["planSha256"] == args.approve and
                   repair["role"] == args.role and repair["spec"] == expected,
                   "scratch transport amendment differs from approved paths")
    legacy = deploy.json_file(root / (args.role + ".scratch-plan.json"), repair["previousPlanSha256"])
    deploy.require(legacy == role_spec(args.role, linked_root, linked, legacy=True) and
                   legacy["scratchTag"] != expected["scratchTag"], "prior scratch specification changed")
    old = repair["observedScratchManifest"]
    deploy.require(old is None or isinstance(old, str) and re.fullmatch(r"sha256:[a-f0-9]{64}", old),
                   "prior scratch manifest digest invalid")
    previous_failure(root, args.role, legacy, old, repair["previousFailureProof"])
    return expected, (legacy["scratchTag"], old)


def amend_scratch(args):
    root = deploy.absolute(args.plan)
    plan = deploy.json_file(root / "build-plan.json", args.approve)
    deploy.require(plan["format"] == "rocksuite.registry-rebased-readers.v1", "unknown rebased release plan")
    linked_root, linked = retained(plan)
    legacy = deploy.json_file(root / (args.role + ".scratch-plan.json"), args.approve_scratch)
    deploy.require(legacy == role_spec(args.role, linked_root, linked, legacy=True), "prior scratch specification changed")
    expected = role_spec(args.role, linked_root, linked)
    deploy.require(expected["scratchTag"] != legacy["scratchTag"] and not (root / (args.role + ".metadata.json")).exists(),
                   "already composed role may not acquire a new scratch")
    deploy.guard()
    registry = Registry()
    try:
        repo, old_name = checked_reference(legacy["scratchTag"])
        _, final_name = checked_reference(plan["tags"][args.role])
        _, next_name = checked_reference(expected["scratchTag"])
        old = registry.head_manifest(repo, old_name)
        if args.failed_scratch is not None:
            deploy.require(re.fullmatch(r"sha256:[a-f0-9]{64}", args.failed_scratch) is not None and old == args.failed_scratch,
                           "prior failed scratch registry identity changed")
        else:
            deploy.require(old is None, "existing scratch requires its independently reviewed immutable failure digest")
        proof = None
        if args.failed_proof or args.failed_proof_sha256:
            deploy.require(args.failed_proof and args.failed_proof_sha256, "exact paired scratch failure proof required")
            proof = {"path": str(deploy.absolute(args.failed_proof)), "sha256": args.failed_proof_sha256}
        previous_failure(root, args.role, legacy, old, proof)
        deploy.require(registry.head_manifest(repo, final_name) is None and registry.head_manifest(repo, next_name) is None,
                       "transport amendment requires absent final and new scratch tags")
        value = {"format": "rocksuite.registry-scratch-transport-amendment.v1", "role": args.role, "planSha256": args.approve,
                 "previousPlanSha256": args.approve_scratch, "observedScratchManifest": old, "previousFailureProof": proof, "spec": expected}
        path = root / (args.role + ".scratch-v2-plan.json")
        deploy.write_json(path, value, reuse=True)
        print(json.dumps({"role": args.role, "scratchPlanSha256": hashlib.sha256(deploy.checked(path)).hexdigest(),
                          "tag": expected["scratchTag"], "previousScratchManifest": old}, sort_keys=True))
    finally:
        registry.close()


def stock_guard_parent(args):
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "_construct", "--plan", args.plan,
               "--approve", args.approve, "--role", args.role, "--approve-scratch", args.approve_scratch]
    if getattr(args, "amended_scratch", False):
        command.append("--amended-scratch")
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
    scratch = root / (role + "-scratch-v2")
    intent = root / (role + ".scratch-v2-init.json")
    earlier = intent.exists()
    deploy.write_json(intent, {"role": role, "tag": spec["scratchTag"]}, reuse=True)
    if scratch.exists():
        deploy.require(earlier and scratch.is_dir() and not scratch.is_symlink(), "scratch staging is not an owned directory")
        shutil.rmtree(scratch)
    scratch.mkdir(mode=0o700)
    try:
        context = scratch / "context.tar"
        scratch_context(linked_root, context, role, spec["paths"])
        packaging_pressure()
        metadata = root / (role + ".scratch-v2-buildkit.json")
        deploy.require(not metadata.exists(), "scratch build already returned metadata but its tag is unavailable")
        command = ["docker", "buildx", "build", "--builder", "topomare-guarded", "--platform", "linux/amd64",
                   "--progress", "plain", "--no-cache", "--provenance=false", "--sbom=false", "--target", role, "--tag", spec["scratchTag"],
                   "--output", "type=image,push=true,oci-mediatypes=true,compression=gzip",
                   "--metadata-file", str(metadata), "--build-arg", "SOURCE_DATE_EPOCH=0"]
        for label, value in spec["scratchLabels"].items():
            command.extend(["--label", label + "=" + value])
        with context.open("rb") as source:
            deploy.require(subprocess.run(command + ["-"], stdin=source, check=False).returncode == 0, "guarded scratch build failed")
        return deploy.json_file(metadata)["containerimage.digest"]
    finally:
        shutil.rmtree(scratch)


def construct(args):
    stock_guard_parent(args)
    root = deploy.absolute(args.plan)
    plan = deploy.json_file(root / "build-plan.json", args.approve)
    deploy.require(plan["format"] == "rocksuite.registry-rebased-readers.v1", "unknown rebased release plan")
    linked_root, linked = retained(plan)
    spec, previous = selected_spec(root, plan, linked_root, linked, args)
    registry = Registry()
    try:
        repo, scratch_name = checked_reference(spec["scratchTag"])
        _, final_name = checked_reference(plan["tags"][args.role])
        if previous is not None:
            old_repo, old_name = checked_reference(previous[0])
            deploy.require(old_repo == repo and registry.head_manifest(repo, old_name) == previous[1],
                           "previous scratch registry identity changed after amendment")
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
    suffix = ".scratch-v2-plan.json" if getattr(args, "amended_scratch", False) else ".scratch-plan.json"
    deploy.checked(root / (args.role + suffix), args.approve_scratch)
    command = [deploy.GUARD, "run", "--profile", deploy.PROFILE, "--expected-growth-gib", "1",
               "--label", "Reader scratch and rebase " + args.role, "--",
               sys.executable, "-B", str(Path(__file__).resolve()), "_construct", "--plan", args.plan,
               "--approve", args.approve, "--role", args.role, "--approve-scratch", args.approve_scratch]
    if getattr(args, "amended_scratch", False):
        command.append("--amended-scratch")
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
    for action in ("run", "_construct", "amend-scratch"):
        p = modes.add_parser(action)
        p.add_argument("--plan", required=True)
        p.add_argument("--approve", required=True)
        p.add_argument("--role", required=True, choices=deploy.LINKED_ROLES)
        p.add_argument("--approve-scratch", required=True)
        if action == "amend-scratch":
            p.add_argument("--failed-scratch")
            p.add_argument("--failed-proof")
            p.add_argument("--failed-proof-sha256")
        else:
            p.add_argument("--amended-scratch", action="store_true")
    args = parser.parse_args()
    try:
        {"prepare": prepare, "run": run, "_construct": construct, "amend-scratch": amend_scratch}[args.mode](args)
    except (ValueError, KeyError, TypeError, OSError, tarfile.TarError, http.client.HTTPException) as error:
        parser.exit(1, f"reader registry composition blocked: {error}\n")


if __name__ == "__main__":
    main()
