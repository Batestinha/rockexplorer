#!/usr/bin/env python3
"""Stage and operate the reviewed RockSuite reader overlays from exact hosted bytes."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tarfile
import time

HERE = Path(__file__).resolve().parent
GUARD = "/usr/local/libexec/topomare-guarded-build"
PROFILE = "/etc/topomare/host-profile.json"
PRESSURE = Path("/run/topomare/pressure-state.json")
STARVATION = Path("/run/topomare/workload-summary/background-throttle.json")
PROBES = {
    "rockdb-api": "http://127.0.0.1:3340/health/ready",
    "rockdb-web": "http://127.0.0.1:3341/health/live",
    "rockdev-web": "http://127.0.0.1:3330/",
}
REGISTRY = r"169\.254\.74\.1:5055/topomare/[a-z0-9][a-z0-9._/-]{0,112}"
DIGEST = r"[a-f0-9]{64}"
COMMIT = r"[a-f0-9]{40}"
IMAGE = REGISTRY + r"@sha256:" + DIGEST
ROLES = {
    "rockdb-api": ("rockdb", "api", "ROCKDB_API_IMAGE", {"packages", "services", "node_modules"}),
    "rockdb-web": ("rockdb", "web", "ROCKDB_WEB_IMAGE", {"dist"}),
    "rockdev-drawpile-revision": ("rockdev", "drawing-revision-producer", "ROCKDEV_DRAWPILE_EXPORT_WORKER_IMAGE",
                                 {"packages", "services", "node_modules", "scripts"}),
    "rockdev-api": ("rockdev", "api", "ROCKDEV_API_IMAGE", {"packages", "services", "node_modules", "ops"}),
    "rockdev-web": ("rockdev", "web", "ROCKDEV_WEB_IMAGE", {"dist"}),
}
NATIVE_ENV = {
    "ROCKDEV_DRAWPILE_EXPORT_NATIVE_SHA256": ["ROCKDEV_DRAWPILE_EXPORT_NATIVE_SHA256", "ROCKDEV_DRAWPILE_REVISION_NATIVE_SHA256"],
    "ROCKDEV_DRAWPILE_EXPORT_PROTOCOL_SHA256": ["ROCKDEV_DRAWPILE_EXPORT_PROTOCOL_SHA256", "ROCKDEV_DRAWPILE_REVISION_PROTOCOL_SHA256"],
}
MANIFEST = "/app/services/drawpile-export-worker/runtime-integrity-v1.json"
PROTOCOL = "/app/services/drawpile-export-worker/export-protocol-v1.json"


def require(condition, label):
    if not condition:
        raise ValueError(label)


def match(pattern, value, label):
    require(isinstance(value, str) and re.fullmatch(pattern, value), label)
    return value


def absolute(value):
    path = Path(value)
    require(path.is_absolute() and path.resolve() == path and path != Path("/"), "expected a canonical absolute path")
    return path


def file_open(path, limit):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    data = os.fdopen(fd, "rb")
    before = os.fstat(data.fileno())
    if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= limit:
        data.close()
        raise ValueError("unexpected file type or length")
    return data, before


def stable_file(data, before):
    after = os.fstat(data.fileno())
    require(all(getattr(before, field) == getattr(after, field)
                for field in ("st_dev", "st_ino", "st_size", "st_mtime_ns", "st_ctime_ns")), "input changed during read")


def checked(path, expected=None, limit=2**20):
    data, before = file_open(path, limit)
    with data:
        raw = data.read()
        stable_file(data, before)
    if expected is not None:
        require(hashlib.sha256(raw).hexdigest() == match(DIGEST, expected, "expected SHA-256"), "input SHA-256 mismatch")
    return raw


def json_file(path, expected=None):
    return json.loads(checked(path, expected))


def write_new(path, data):
    with open(path, "xb") as output:
        os.chmod(path, 0o600)
        output.write(data)


def write_json(path, value):
    write_new(path, (json.dumps(value, indent=2, sort_keys=True) + "\n").encode())


def call(args, timeout=30, cwd=None, capture=True):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("COMPOSE_", "DOCKER_"))}
    result = subprocess.run(args, cwd=cwd, env=env, stdout=subprocess.PIPE if capture else None,
                            stderr=subprocess.PIPE, timeout=timeout, check=False)
    require(result.returncode == 0, "command failed: " + Path(args[0]).name + " " + args[1])
    return result.stdout


def guard():
    for path in (PRESSURE, STARVATION):
        age = time.time() - path.stat().st_mtime
        require(0 <= age < 90, "stale host pressure evidence")
    pressure = json_file(PRESSURE)
    starvation = json_file(STARVATION)
    require(0 <= pressure["ioFullAvg10"] < 5 and pressure["consecutiveIoSamples"] == 0 and
            pressure["emergencyMode"] is False and starvation["starving"] is False and
            starvation["throttled"] is False, "host pressure guard is closed")


def git(repo, *args):
    return call(["git", "-C", str(repo), *args])


def unpack(path, destination, identity, roots):
    limit = 768 * 1024 * 1024
    data, before = file_open(path, limit)
    with data:
        require(before.st_size == identity["bytes"], "archive length differs")
        require(hashlib.file_digest(data, "sha256").hexdigest() == identity["sha256"], "archive digest differs")
        data.seek(0)
        seen = set()
        total = 0
        with tarfile.open(fileobj=data, mode="r:") as archive:
            for member in archive:
                relative = PurePosixPath(member.name)
                require(not relative.is_absolute() and relative.parts and
                        relative.parts[0] in roots and ".." not in relative.parts and
                        relative.as_posix() not in seen and len(seen) < 20_000 and
                        (member.isfile() or member.isdir()), "unsupported or duplicate archive member")
                seen.add(relative.as_posix())
                total += member.size
                require(total <= limit, "archive expansion limit")
                target = destination.joinpath(*relative.parts)
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with archive.extractfile(member) as item, open(target, "xb") as output:
                        shutil.copyfileobj(item, output, length=512 * 1024)
                    target.chmod(0o644)
        stable_file(data, before)
    require(all((destination / root).is_dir() for root in roots), "archive role has missing roots")
    for folder in destination.rglob("*"):
        if folder.is_dir():
            folder.chmod(0o755)
    destination.chmod(0o755)


def prepare(args):
    config = json_file(absolute(args.inputs))
    artifacts = absolute(config["artifacts"])
    out = absolute(args.output)
    receipt = json_file(artifacts / "receipt.json", config["receiptSha256"])
    require(receipt["format"] == "rocksuite.reader-release.v1", "unknown hosted receipt")
    require(receipt["run"]["id"] == config["runId"] and receipt["run"]["attempt"] == config["attempt"], "hosted run differs")
    browser = json_file(artifacts / "browser/report.json", receipt["browser"]["sha256"])
    require(not browser["fixtureErrors"] and len(browser["cases"]) == 4 and
            {case["name"] for case in browser["cases"] if case["passed"]} ==
            {f"chromium-{app}-{view}" for app in ("rockdb", "rockdev") for view in ("desktop", "mobile")},
            "missing accepted browser results")
    prefixes = config["outputRepositories"]
    bases = config["bases"]
    require(set(prefixes) == set(bases) == set(ROLES), "expected exact five role images")
    require(len(set(prefixes.values())) == 5, "distinct output repositories required")
    for role, base in bases.items():
        match(IMAGE, base, role + " base is not a reviewed local digest reference")
        match(REGISTRY, prefixes[role], role + " output repository is outside the local registry")
    repos = {name: absolute(path) for name, path in config["repos"].items()}
    require(set(repos) == {"rockdb", "rockdev"}, "expected both application checkouts")
    require(receipt["run"]["workflowCommit"] == match(COMMIT, config["workflowCommit"], "invalid workflow commit"),
            "hosted workflow revision differs")
    for name in ("rockexplorer", "rockdb", "rockdev"):
        require(receipt["sources"][name]["commit"] == match(COMMIT, config["commits"][name], "invalid approved source"),
                "hosted source differs")
    package_sha = match(DIGEST, receipt["pins"]["rockdb"]["sha256"], "invalid package digest")
    require(package_sha == receipt["pins"]["rockdev"]["sha256"] == config["packageSha256"], "package pins differ")
    for app in ("rockdb", "rockdev"):
        source = receipt["sources"][app]
        commit = match(COMMIT, source["commit"], app + " commit is invalid")
        require(git(repos[app], "rev-parse", commit + "^{tree}").decode().strip() == source["tree"],
                app + " checkout does not contain the tested tree")
    overlays = {item["app"] + "-" + item["role"]: item for item in receipt["overlays"]}
    require(len(receipt["overlays"]) == len(overlays) and set(overlays) == set(ROLES), "hosted overlay set differs")
    if not args.offline:
        guard()
    out.mkdir(mode=0o700)
    contents = out / "context"
    contents.mkdir()
    shutil.copyfile(HERE / "Dockerfile.qualified-overlays", contents / "Dockerfile")
    for role, overlay in overlays.items():
        if not args.offline:
            guard()
        require(overlay["filename"] == role + ".tar", "unexpected artifact name")
        unpack(artifacts / overlay["filename"], contents / role, overlay, ROLES[role][3])
    configs = {
        "rockdb": ["nginx.conf"],
        "rockdev": ["nginx.conf", "nginx-isolation-headers.inc", "explorer-provider.nginx.conf"],
    }
    for app, files in configs.items():
        directory = contents / (app + "-web-config")
        directory.mkdir()
        for filename in files:
            write_new(directory / filename, git(repos[app], "show", receipt["sources"][app]["commit"] + ":ops/images/" + filename))
    context_files = {}
    for entry in sorted(contents.rglob("*")):
        if entry.is_file():
            with entry.open("rb") as stream:
                context_files[entry.relative_to(contents).as_posix()] = hashlib.file_digest(stream, "sha256").hexdigest()
    epoch = match(r"[0-9]{1,16}-[0-9]{1,6}", str(config["runId"]) + "-" + str(config["attempt"]), "invalid run identity")
    commands = {}
    tags = {}
    for role, (app, _, _, _) in ROLES.items():
        name = role.upper().replace("-", "_")
        tag = prefixes[role] + ":" + receipt["sources"][app]["commit"] + "-" + epoch
        tags[role] = tag
        values = {r.upper().replace("-", "_") + "_BASE_IMAGE": digest for r, digest in bases.items()}
        for app_name in ("rockdb", "rockdev"):
            prefix = app_name.upper()
            values[prefix + "_SOURCE_COMMIT"] = receipt["sources"][app_name]["commit"]
            values[prefix + "_SOURCE_TREE"] = receipt["sources"][app_name]["tree"]
        merger = receipt["publicBuildInputs"]["VITE_ROCKDEV_MERGIN_URL"]
        match(r"https://rockdevmap\.topomare\.de/projects/topomare/rockdev(?:-field-v[2-5])?", merger, "invalid public Mergin input")
        values.update(SHARED_PACKAGE_SHA256=package_sha, VITE_ROCKDEV_MERGIN_URL=merger)
        values[name + "_ARTIFACT_SHA256"] = overlays[role]["sha256"]
        command = [GUARD, "run", "--profile", PROFILE, "--expected-growth-gib", "2",
                   "--", "docker", "buildx", "build", "--builder", "topomare-guarded", "--platform", "linux/amd64",
                   "--target", role, "--push", "--tag", tag, "--metadata-file", str(out / (role + ".metadata.json"))]
        for key, value in values.items():
            command.extend(["--build-arg", key + "=" + value])
        commands[role] = command + [str(contents)]
    write_json(out / "build-plan.json", {"commands": commands, "tags": tags, "bases": bases, "sources": receipt["sources"],
        "receiptSha256": config["receiptSha256"], "packageSha256": package_sha, "overlays": overlays,
        "contextFiles": context_files, "repos": {k:str(v) for k,v in repos.items()}})


def verify_context(directory, expected):
    actual = {}
    for entry in sorted(directory.rglob("*")):
        require(not entry.is_symlink() and (entry.is_dir() or entry.is_file()), "build context has a special file")
        if entry.is_file():
            with entry.open("rb") as data:
                actual[entry.relative_to(directory).as_posix()] = hashlib.file_digest(data, "sha256").hexdigest()
    require(actual == expected, "build context changed after the plan was reviewed")


def build(args):
    root = absolute(args.plan)
    plan = json_file(root / "build-plan.json", args.approve)
    require(args.role in ROLES, "invalid role")
    guard()
    verify_context(root / "context", plan["contextFiles"])
    metadata = root / (args.role + ".metadata.json")
    require(not metadata.exists(), "build metadata exists; reconcile the attempted image")
    tag = plan["tags"][args.role]
    registry = subprocess.run(["docker", "buildx", "imagetools", "inspect", tag], capture_output=True, timeout=30)
    require(registry.returncode != 0 and re.search(rb"manifest unknown|not found|name unknown", registry.stderr, re.I),
            "candidate tag exists or registry absence was not proved")
    command = plan["commands"][args.role]
    require(command[:2] == [GUARD, "run"] and ["docker", "buildx", "build", "--builder", "topomare-guarded"] ==
            command[command.index("--") + 1:command.index("--") + 6], "build does not use the guarded shared builder")
    call(command, timeout=180, capture=False)


def extract_digest(root, plan, role):
    metadata = json_file(root / (role + ".metadata.json"))
    digest = match(r"sha256:" + DIGEST, metadata.get("containerimage.digest"), "build returned no immutable digest")
    return plan["tags"][role].rsplit(":", 1)[0] + "@" + digest


def image_labels(image):
    return json.loads(call(["docker", "image", "inspect", "--format", "{{json .Config.Labels}}", image]))


def native_binding(image, name):
    script = f"""const fs=require('node:fs/promises'),crypto=require('node:crypto');
async function hash(path) {{
 const fd=await fs.open(path,'r');
 try {{
  const info=await fd.stat();
  if(!info.isFile()||info.size<1||info.size>536870912) throw Error('bounded runtime file required');
  const digest=crypto.createHash('sha256');
  for await(const part of fd.createReadStream({{autoClose:false}})) digest.update(part);
  return digest.digest('hex');
 }} finally {{ await fd.close(); }}
}}
async function main() {{
 const manifest=JSON.parse(await fs.readFile({json.dumps(MANIFEST)},'utf8'));
 const paths=[['native-verifier-cli','/app/services/drawpile-export-worker/dist/native-verifier-cli.js'],
  ['dprectool','/usr/local/bin/dprectool'],['drawpile-cmd','/usr/local/bin/drawpile-cmd']];
 const files=[];
 for(const [name,path] of paths) files.push({{name,sha256:await hash(path)}});
 const protocol=await hash({json.dumps(PROTOCOL)});
 if(manifest.schemaVersion!=='rockdev.drawpile-export-runtime-integrity.v1'||manifest.protocolSha256!==protocol||
  JSON.stringify(files)!==JSON.stringify(manifest.files)) process.exit(5);
 console.log(JSON.stringify({{manifest:await hash({json.dumps(MANIFEST)}),protocol}}));
}}
const deadline=setTimeout(()=>process.exit(5),20000);
main().then(()=>clearTimeout(deadline)).catch(()=>process.exit(5));"""
    return json.loads(call(["docker", "run", "--rm", "--name", name, "--pull", "never",
                            "--network", "none", "--read-only", "--cgroup-parent", "topomare-work-light.slice",
                            "--cpu-shares", "128", "--memory", "256m", "--memory-swap", "256m", "--pids-limit", "32",
                            "--entrypoint", "node", image, "-e", script], timeout=30))


def replace_env(raw, changes):
    remaining = dict(changes)
    seen = set()
    lines = []
    for line in raw.decode("utf8").splitlines(keepends=True):
        prefix, sep, old_value = line.partition("=")
        if sep and prefix in changes:
            require(prefix not in seen and old_value.strip() != "", "missing or duplicate release environment key")
            seen.add(prefix)
            ending = "\r\n" if line.endswith("\r\n") else "\n" if line.endswith("\n") else ""
            line = prefix + "=" + remaining.pop(prefix) + ending
        lines.append(line)
    require(not remaining, "expected role or integrity variable is absent")
    return "".join(lines).encode()


def compose(project, env):
    return ["docker", "compose", "--project-name", project["name"], "--project-directory", project["directory"],
            "--env-file", str(env), *[value for path in project["files"] for value in ("--file", path)]]


def normalize(compose_model, project_name, image_map):
    services = compose_model["services"]
    roles = [role for role, (app, _, _, _) in ROLES.items() if app == project_name]
    for role in roles:
        service = ROLES[role][1]
        require(services[service]["image"] == image_map[role], role + " rendered an unexpected image")
        services[service]["image"] = "<reviewed overlay>"
    if project_name == "rockdev":
        dormant = services["drawpile-export-worker"]
        require(dormant["image"] == image_map["rockdev-drawpile-revision"] and dormant.get("profiles") == ["heavy"],
                "the dormant export service does not use the reviewed heavy image")
        dormant["image"] = "<reviewed overlay>"
        for service, key_set in (("drawing-revision-producer", [pair[1] for pair in NATIVE_ENV.values()]),
                                 ("drawpile-export-worker", [pair[0] for pair in NATIVE_ENV.values()])):
            if service in services:
                for key in key_set:
                    match(DIGEST, services[service]["environment"].pop(key), "missing runtime integrity SHA")
    return compose_model


def stage(args):
    root = absolute(args.plan)
    plan = json_file(root / "build-plan.json", args.approve)
    layout = json_file(absolute(args.inputs))
    require(set(layout) == {"rockdb", "rockdev"}, "expected both Compose projects")
    images = {}
    for role, (app, _, _, _) in ROLES.items():
        image = extract_digest(root, plan, role)
        match(IMAGE, image, "unqualified output image")
        labels = image_labels(image)
        require(labels.get("org.opencontainers.image.revision") == plan["sources"][app]["commit"] and
                labels.get("de.topomare.source.tree") == plan["sources"][app]["tree"] and
                labels.get("de.topomare.rockexplorer.package.sha256") == plan["packageSha256"] and
                labels.get("de.topomare.reader-overlay.sha256") == plan["overlays"][role]["sha256"] and
                labels.get("de.topomare.reader-overlay.base") == plan["bases"][role], "candidate image label mismatch")
        images[role] = image
    guard()
    probe_name = "reader-drawpile-inspect-" + args.approve[:16]
    hashes = native_binding(images["rockdev-drawpile-revision"], probe_name)
    out = root / "activation"
    out.mkdir(mode=0o700)
    projects = {}
    for name, entry in layout.items():
        raw = checked(absolute(entry["environment"]), entry["environmentSha256"])
        directory = str(absolute(entry["directory"]))
        files = [str(absolute(path)) for path in entry["files"]]
        require(files and len(files) == len(set(files)) and len(files) <= 16, "invalid exact Compose file list")
        project = {"name": name, "directory": directory, "files": files, "composeSha256": {
            path: hashlib.sha256(checked(Path(path), limit=1024 * 1024)).hexdigest() for path in files}}
        changes = {key: images[role] for role, (app, _, key, _) in ROLES.items() if app == name}
        if name == "rockdev":
            changes.update(ROCKDEV_DRAWPILE_EXPORT_NATIVE_SHA256=match(DIGEST, hashes["manifest"], "invalid native manifest hash"),
                           ROCKDEV_DRAWPILE_EXPORT_PROTOCOL_SHA256=match(DIGEST, hashes["protocol"], "invalid protocol hash"))
        old, new = out / (name + ".rollback.env"), out / (name + ".candidate.env")
        updated = replace_env(raw, changes)
        write_new(old, raw)
        write_new(new, updated)
        inputs = ["--profile", "*", "config", "--format", "json"]
        baseline = json.loads(call(compose(project, old) + inputs))
        candidate = json.loads(call(compose(project, new) + inputs))
        require(normalize(baseline, name, plan["bases"]) == normalize(candidate, name, images),
                "rendered stack changed beyond the reviewed reader roles")
        for role, (app, service, _, _) in ROLES.items():
            if app == name:
                require(observed(project, old, role) == (plan["bases"][role], True), "retained role is no longer ready: " + service)
        if name == "rockdev":
            outbox = service_state(project, old, "drawpile-outbox-worker")
            require(outbox[1], "the existing outbox worker is unavailable")
            project["outbox"] = outbox[0]
        repo = absolute(plan["repos"][name])
        require(git(repo, "rev-parse", "HEAD").decode().strip() == plan["sources"][name]["commit"],
                "the production validator worktree is not on the accepted source")
        require(not git(repo, "status", "--porcelain", "--untracked-files=no"), "the validator checkout is dirty")
        call(["node", "ops/production/validate-deployment.mjs", "release", "--env", str(new)], cwd=repo, timeout=90)
        project["validator"] = str(repo)
        project["commit"] = plan["sources"][name]["commit"]
        projects[name] = {**project, "old": hashlib.sha256(raw).hexdigest(), "new": hashlib.sha256(updated).hexdigest()}
    write_json(out / "plan.json", {"projects": projects, "before": plan["bases"], "after": images,
                                 "nativeIntegrity": hashes, "nativeProbeName": probe_name, "buildPlanSha256": args.approve})


def service_state(project, env, service):
    ids = call(compose(project, env) + ["ps", "-a", "-q", service]).decode().splitlines()
    require(len(ids) == 1 and re.fullmatch(r"[a-f0-9]{12,64}", ids[0]), "running service identity changed: " + service)
    fields = "{{.Config.Image}}|{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}"
    image, running, health = call(["docker", "inspect", "--format", fields, ids[0]]).decode().strip().split("|")
    return match(IMAGE, image, "service image is not pinned: " + service), running == "true" and health in {"healthy", ""}


def observed(project, env, role):
    image, ready = service_state(project, env, ROLES[role][1])
    if ready and role in PROBES:
        try:
            call(["curl", "--noproxy", "*", "-fsS", "--max-time", "5", "-o", "/dev/null", PROBES[role]], timeout=7)
        except (ValueError, subprocess.TimeoutExpired):
            ready = False
    return image, ready


def apply(args):
    root = absolute(args.plan) / "activation"
    plan = json_file(root / "plan.json", args.approve)
    activate = args.operation == "activate"
    target = plan["after" if activate else "before"]
    guard()
    envs = {}
    for app, project in plan["projects"].items():
        for path, digest in project["composeSha256"].items():
            checked(Path(path), digest)
        previous = root / (app + ".rollback.env")
        candidate = root / (app + ".candidate.env")
        checked(previous, project["old"])
        checked(candidate, project["new"])
        envs[app] = candidate if activate else previous
        if "outbox" in project:
            require(service_state(project, envs[app], "drawpile-outbox-worker") == (project["outbox"], True),
                    "the existing outbox worker changed")
        repo = absolute(project["validator"])
        require(git(repo, "rev-parse", "HEAD").decode().strip() == project["commit"] and
                not git(repo, "status", "--porcelain", "--untracked-files=no"), "the validator checkout changed")
    for role, (app, _, _, _) in ROLES.items():
        current_image, ready = observed(plan["projects"][app], envs[app], role)
        allowed = {plan["before"][role]} if activate else {plan["before"][role], plan["after"][role]}
        require(current_image in allowed and (ready or not activate), "unreviewed starting state: " + role)
        image_labels(target[role])
    marker = root / ("attempt-" + args.operation + ".json")
    write_json(marker, {"approvedPlanSha256": args.approve, "operation": args.operation})
    for role, (app, service, _, _) in ROLES.items():
        guard()
        project, env = plan["projects"][app], envs[app]
        if observed(project, env, role) != (target[role], True):
            call(compose(project, env) + ["up", "-d", "--no-deps", "--pull", "never",
                 "--wait", "--wait-timeout", "90", service], timeout=105, capture=False)
        require(observed(project, env, role) == (target[role], True), "unexpected readiness or digest after changing " + role)
        write_json(root / (args.operation + "-" + role + ".json"), {"image": target[role], "status": "ready"})
    for app, project in plan["projects"].items():
        guard()
        if "outbox" in project:
            require(service_state(project, envs[app], "drawpile-outbox-worker") == (project["outbox"], True),
                    "the existing outbox worker changed")
        if activate:
            receipt = call(["node", "ops/production/validate-deployment.mjs", "live", "--env", str(envs[app])],
                           cwd=project["validator"], timeout=90)
            write_json(root / (app + ".live.json"), json.loads(receipt))
    write_json(root / ("applied-" + args.operation + ".json"), {"images": target, "approvedPlanSha256": args.approve})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--inputs", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--offline", action="store_true", help="prepare artifact files on a workstation without the host pressure guard")
    for operation in ("build", "stage", "activate", "rollback"):
        p = sub.add_parser(operation)
        p.add_argument("--plan", required=True)
        p.add_argument("--approve", required=True)
        if operation == "build":
            p.add_argument("--role", choices=ROLES, required=True)
        if operation == "stage":
            p.add_argument("--inputs", required=True)
    args = parser.parse_args()
    action = {"prepare": prepare, "build": build, "stage": stage, "activate": apply, "rollback": apply}[args.operation]
    try:
        action(args)
    except (ValueError, KeyError, TypeError, subprocess.TimeoutExpired, OSError, tarfile.TarError) as error:
        parser.exit(1, f"reader deployment blocked: {error}\n")


if __name__ == "__main__":
    main()
