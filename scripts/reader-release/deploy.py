#!/usr/bin/env python3
"""Stage and operate the reviewed RockSuite reader overlays from exact hosted bytes."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import ssl
import signal
import subprocess
import tarfile
import tempfile
import time

HERE = Path(__file__).resolve().parent
GUARD = "/usr/local/libexec/topomare-guarded-build"
PROFILE = "/etc/topomare/host-profile.json"
PRESSURE = Path("/run/topomare/pressure-state.json")
STARVATION = Path("/run/topomare/workload-summary/background-throttle.json")
CONFIG = Path("/etc/topomare")
REGISTRY = r"169\.254\.74\.1:5055/topomare/[a-z0-9][a-z0-9._/-]{0,112}"
DIGEST = r"[a-f0-9]{64}"
COMMIT = r"[a-f0-9]{40}"
IMAGE = REGISTRY + r"@sha256:" + DIGEST
ROLES = {
    "rockdb-api": ("rockdb", "api", "ROCKDB_API_IMAGE", {"packages", "services", "node_modules"}),
    "rockdb-web": ("rockdb", "web", "ROCKDB_WEB_IMAGE", {"dist"}),
    "rockdb-operator": ("rockdb", "migration", "ROCKDB_OPERATOR_IMAGE", {"packages", "operator", "db", "ops", "node_modules"}),
    "rockdev-drawpile-revision": ("rockdev", "drawing-revision-producer", "ROCKDEV_DRAWPILE_EXPORT_WORKER_IMAGE",
                                 {"packages", "services", "node_modules", "scripts"}),
    "rockdev-api": ("rockdev", "api", "ROCKDEV_API_IMAGE", {"packages", "services", "node_modules", "ops"}),
    "rockdev-web": ("rockdev", "web", "ROCKDEV_WEB_IMAGE", {"dist"}),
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


BROWSER_LIMIT = 2 * 1024 * 1024
BROWSER_MARKED = "browser/report.json"
BROWSER_PENDING = "pending-source-browser/report.json"
BROWSER_GRADE = "marked-grade-browser/report.json"
BROWSER_DOCUMENTARY = "documentary-photo-browser/report.json"


def marked_grades_required(version):
    return tuple(map(int, re.match(r"(\d+)\.(\d+)\.(\d+)", version).groups())) >= (2, 15, 2)


def documentary_required(version):
    return tuple(map(int, re.match(r"(\d+)\.(\d+)\.(\d+)", version).groups())) >= (2, 15, 3)


def browser_specs(receipt):
    """Use both admitted package pins, not a caller-declared release mode."""
    pins = receipt["pins"]
    version = pins["rockdev"]["version"]
    require(version == pins["rockdb"]["version"], "browser package versions differ")
    match(r"[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?", version, "invalid browser package version")
    major, minor = map(int, version.split(".")[:2])
    digest = match(DIGEST, pins["rockdev"]["sha256"], "invalid browser package digest")
    require(digest == pins["rockdb"]["sha256"], "browser package digests differ")
    specs = {BROWSER_MARKED: receipt["browser"]}
    if major > 2 or major == 2 and minor >= 15:
        require("pendingSourceAssessmentBrowser" in receipt, "missing independent pending-source browser receipt")
        specs[BROWSER_PENDING] = receipt["pendingSourceAssessmentBrowser"]
    else:
        require("pendingSourceAssessmentBrowser" not in receipt, "unexpected pending-source browser receipt")
    if marked_grades_required(version):
        require("markedGradeBrowser" in receipt, "missing independent marked-grade browser receipt")
        specs[BROWSER_GRADE] = receipt["markedGradeBrowser"]
    else:
        require("markedGradeBrowser" not in receipt, "unexpected marked-grade browser receipt")
    if documentary_required(version):
        require("documentaryPhotoBrowser" in receipt, "missing independent documentary-photo browser receipt")
        specs[BROWSER_DOCUMENTARY] = receipt["documentaryPhotoBrowser"]
    else:
        require("documentaryPhotoBrowser" not in receipt, "unexpected documentary-photo browser receipt")
    for spec in specs.values():
        require(set(spec) == {"sha256", "bytes"} and type(spec["bytes"]) is int and 0 < spec["bytes"] <= BROWSER_LIMIT,
                "invalid bounded browser report")
        match(DIGEST, spec["sha256"], "invalid browser report digest")
    require(len({spec["sha256"] for spec in specs.values()}) == len(specs), "browser reports must be independent")
    return version, digest, specs


def browser_report(raw, spec, name, version=None):
    require(len(raw) == spec["bytes"] and hashlib.sha256(raw).hexdigest() == spec["sha256"],
            "browser report bytes differ from accepted seal")
    data = json.loads(raw)
    cases = data["cases"]
    require(data["fixtureErrors"] == [] and len(cases) == 4 and
            all(case["passed"] is True for case in cases) and
            {case["name"] for case in cases} ==
            {f"chromium-{app}-{view}" for app in ("rockdb", "rockdev") for view in ("desktop", "mobile")},
            "missing accepted browser results")
    for case in cases:
        key, yes, no = {
            BROWSER_MARKED: ("markedRecord", ("cliffPin", "markedPlacement", "hiddenLegacy", "verifiedPhoto"), ("routePin",)),
            BROWSER_PENDING: ("pendingAssessments", ("verifiedPhoto", "guideMapsPending", "independentGuideMaps", "parking"),
                              ("cliffPin", "routePin", "adjacentLocationPending")),
            BROWSER_GRADE: ("markedGrades", ("gradeRead", "gradeReason", "sourceConversion", "markedPitch",
                                             "verifiedSibling", "independentCommunity", "markedSourceBaseline", "cliffPin"), ("routePin",)),
            BROWSER_DOCUMENTARY: ("documentary", ("documentaryLabel", "credit", "accessible", "noTopoLegend", "noTopoAction",
                              "noDocumentaryPending", "climbLinePending", "verifiedOtherView", "withholdsStale",
                              "noCliffInheritance", "legacyWithoutFlag", "legacyPendingUnchanged"), ())
        }[name]
        controls = case.get(key, {})
        require(all(controls.get(k) is True for k in yes) and all(controls.get(k) is False for k in no),
                "browser report case has wrong or missing independent controls")
        if name == BROWSER_DOCUMENTARY:
            match(DIGEST, controls.get("documentarySha256", ""), "missing documentary image digest")
            match(r"[a-f0-9-]{36}", controls.get("documentaryPhoto", ""), "missing documentary asset identity")
        if name == BROWSER_GRADE:
            expected = True if case["name"].startswith("chromium-rockdev-") else "not_applicable"
            require(controls.get("editor") is expected if expected is True else controls.get("editor") == expected,
                    "missing marked grade editor control")
        if name == BROWSER_PENDING and version and marked_grades_required(version):
            m = controls.get("mapControl", {})
            v = m.get("viewport", {})
            require(m.get("finalPointInViewport") is True and m.get("exactKnownPoint") is True and
                    type(m.get("initialPointInViewport")) is bool and
                    m.get("centeredToIndependentPoint") is not m["initialPointInViewport"] and
                    type(m.get("centeredToIndependentPoint")) is bool and
                    type(m.get("observations")) is int and 1 <= m["observations"] <= 24 and
                    all(type(v.get(k)) is int and v[k] > 0 for k in ("width", "height")),
                    "missing independently positioned map control")


def browser_qualification(path, expected):
    path = absolute(path)
    receipt = json_file(path, expected)
    require(receipt["format"] == "rocksuite.reader-release.v1", "unknown hosted receipt")
    version, digest, specs = browser_specs(receipt)
    for name, spec in specs.items():
        browser_report(checked(absolute(path.parent / name), spec["sha256"], BROWSER_LIMIT), spec, name, version)
    return {"receipt": str(path), "receiptSha256": expected, "packageVersion": version,
            "packageSha256": digest, "reports": specs}


def verify_plan_browser(plan):
    proof = plan.get("browserQualification")
    require(isinstance(proof, dict), "missing browser qualification on approved plan")
    require(browser_qualification(proof["receipt"], plan["receiptSha256"]) == proof and
            proof["packageSha256"] == plan["packageSha256"] and
            json_file(absolute(proof["receipt"]), plan["receiptSha256"])["sources"] == plan["sources"],
            "approved plan browser qualification changed")
    return proof

def write_new(path, data):
    with open(path, "xb") as output:
        os.chmod(path, 0o600)
        output.write(data)


def write_json(path, value, *, reuse=False):
    data = (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()
    try:
        write_new(path, data)
    except FileExistsError:
        require(reuse and checked(path) == data, "existing stage receipt differs")


def call(args, timeout=30, cwd=None, capture=True):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("COMPOSE_", "DOCKER_", "ROCKDB_", "ROCKDEV_"))}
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


def check_catalog_api_inventory(directory, inventory):
    roots = {"packages/contracts", "services/api/dist", "services/api/assets", "services/api/guidebook-map",
             "node_modules/@topomare/rockexplorer", "node_modules/@topomare/geography-client",
             "node_modules/pmtiles", "node_modules/fflate"}
    require(set(inventory) == roots, "Catalog API base receipt has unexpected roots")
    inert = ("packages/contracts/fixtures/", "packages/contracts/schemas/", "packages/contracts/src/",
             "packages/contracts/test/")
    covered = 0
    for root, entries in inventory.items():
        require(isinstance(entries, list), "Catalog API base roster is invalid")
        for path, kind in entries:
            relative = PurePosixPath(path)
            require(kind == "file" and relative.as_posix() == path and ".." not in relative.parts and
                    path.startswith(root + "/"), "Catalog API base has a nonregular or escaping path")
            if root == "services/api/guidebook-map" or path.startswith(inert) or path == "packages/contracts/tsconfig.json":
                continue
            require((directory / relative).is_file(), "Catalog API linked overlay leaves an unexpected retained runtime file")
            covered += 1
    require(covered > 0 and (directory / "services/api/guidebook-map/guidebook-map.html").is_file(),
            "Catalog API overlay is missing its compiled guidebook")


def prepare(args):
    config = json_file(absolute(args.inputs))
    artifacts = absolute(config["artifacts"])
    out = absolute(args.output)
    receipt = json_file(artifacts / "receipt.json", config["receiptSha256"])
    require(receipt["format"] == "rocksuite.reader-release.v1", "unknown hosted receipt")
    require(receipt["run"]["id"] == config["runId"] and receipt["run"]["attempt"] == config["attempt"], "hosted run differs")
    browser = browser_qualification(artifacts / "receipt.json", config["receiptSha256"])
    prefixes = config["outputRepositories"]
    bases = config["bases"]
    require(set(prefixes) == set(bases) == set(ROLES), "expected exact six role images")
    require(len(set(prefixes.values())) == len(ROLES), "distinct output repositories required")
    for role, base in bases.items():
        match(IMAGE, base, role + " base is not a reviewed local digest reference")
        match(REGISTRY, prefixes[role], role + " output repository is outside the local registry")
    require(prefixes["rockdb-api"] == bases["rockdb-api"].split("@")[0],
            "linked Catalog API must publish a new tag in its existing registry repository")
    base_api = config["rockdbApiInventory"]
    require(base_api["baseImage"] == bases["rockdb-api"], "Catalog API base receipt does not match the reviewed base")
    inventory = json_file(absolute(base_api["path"]), base_api["sha256"])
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
    check_catalog_api_inventory(contents / "rockdb-api", inventory)
    catalog_service = contents / "rockdb-api/services/api"
    (catalog_service / "guidebook-map").rename(catalog_service / "qualified-guidebook-map")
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
        growth = "1" if role == "rockdb-api" else "2"
        command = [GUARD, "run", "--profile", PROFILE, "--expected-growth-gib", growth,
                   "--", "docker", "buildx", "build", "--builder", "topomare-guarded", "--platform", "linux/amd64",
                   "--progress", "plain", "--pull=false", "--target", role, "--push", "--tag", tag, "--metadata-file", str(out / (role + ".metadata.json"))]
        for key, value in values.items():
            command.extend(["--build-arg", key + "=" + value])
        commands[role] = command + [str(contents)]
    write_json(out / "build-plan.json", {"commands": commands, "tags": tags, "bases": bases, "sources": receipt["sources"],
        "receiptSha256": config["receiptSha256"], "packageSha256": package_sha, "overlays": overlays,
        "browserQualification": browser,
        "contextFiles": context_files, "repos": {k:str(v) for k,v in repos.items()}})


WEB_ROLES = ("rockdb-web", "rockdev-web")
LINKED_ROLES = (*WEB_ROLES, "rockdev-api", "rockdev-drawpile-revision")
COMPLETED_ROLES = ("rockdb-api", "rockdb-operator")
ROCKDEV_API_ROOTS = {
    "packages/contracts", "packages/map-delivery", "services/api/dist", "node_modules/@topomare/rockexplorer",
    "node_modules/@topomare/geography-contracts", "node_modules/@topomare/geography-client",
    "node_modules/@mapbox", "node_modules/pbf",
}
DRAWPILE_ROOTS = {"packages/contracts", "packages/pixel-decoder", "services/drawpile-export-worker/dist",
                  "node_modules/@topomare/rockexplorer"}
NGINX_PRIOR_ROOT = b"  root /usr/share/nginx/html;\n"
NGINX_LINKED_ROOT = b"  root /usr/share/nginx/qualified-reader;\n"


def isolated_web_root(plan, role):
    # A subsequent reader overlay must not serve stale assets inherited
    # in the previous release's qualified-reader directory.
    if marked_grades_required(plan["browserQualification"]["packageVersion"]):
        return "/usr/share/nginx/qualified-reader-" + match(DIGEST, plan["overlays"][role]["sha256"], "invalid web artifact digest")
    return "/usr/share/nginx/qualified-reader"


def linked_nginx(app, raw, root="/usr/share/nginx/qualified-reader"):
    require(re.fullmatch(r"/usr/share/nginx/qualified-reader(?:-[a-f0-9]{64})?", root), "invalid isolated web root")
    require(raw.count(NGINX_PRIOR_ROOT) == 1, "expected exactly one canonical web root")
    config = raw.replace(NGINX_PRIOR_ROOT, b"  root " + root.encode() + b";\n")
    if app == "rockdev":
        # This is the separately provisioned map volume, not the application tree.
        maps = re.compile(rb'(?m)^(  location (?:(?:~\*? )"?\^|= )/maps/[^\n]* \{\n)')
        config, count = maps.subn(lambda match: match.group(1) + b"    root /usr/share/nginx/html;\n", config)
        require(count == 5, "RockDev map routes differ from the approved retained layout")
        spa = b"  location / {\n    try_files $uri $uri/ /index.html;\n  }\n"
        require(config.count(spa) == 1, "RockDev SPA route differs from the accepted source")
        config = config.replace(spa, spa + b"""
  location = /maps {
    root /usr/share/nginx/html;
    try_files $uri $uri/ /index.html;
  }

  location /maps/ {
    root /usr/share/nginx/html;
    try_files $uri $uri/ /index.html;
  }

  location ^~ /assets/ {
    try_files $uri =404;
  }
""")
    return config


def verify_completed(root, plan, completed):
    require(set(completed) == set(COMPLETED_ROLES), "expected verified Catalog API and operator build results")
    images = {}
    for role, evidence in completed.items():
        checked(root / (role + ".metadata.json"), evidence["metadataSha256"])
        image = extract_digest(root, plan, role)
        require(image.rsplit("@", 1)[1] == match(r"sha256:" + DIGEST, evidence["digest"], "invalid completed digest"),
                "completed image differs from the reviewed build: " + role)
        images[role] = image
    return images


def check_rockdev_runtime_inventory(context, roots, inventory):
    require(set(inventory) == roots, "RockDev base receipt has unexpected roots")
    inert_packages = {"packages/contracts", "packages/map-delivery", "packages/pixel-decoder"}
    retained_contract_tests = {"rockdev-geology.test.js", "rockdev-map-nodes.test.js", "rockdev-rock-types.test.js"}
    for root, entries in inventory.items():
        require(isinstance(entries, list), "RockDev role base roster is invalid")
        for path, kind in entries:
            relative = PurePosixPath(path)
            require(relative.as_posix() == path and ".." not in relative.parts and path.startswith(root + "/"),
                    "RockDev role base has an escaping path")
            if path == "packages/map-delivery/node_modules/.bin/pbf" and kind == "symlink":
                continue
            require(kind == "file", "RockDev role base has an unexpected nonregular path")
            if root in inert_packages and str(relative.relative_to(root)).split("/")[0] in {
                "src", "test", "tests", "fixtures", "schemas", "tsconfig.json", "MAKI-LICENSE.txt",
            }:
                continue
            if root == "packages/contracts" and path.startswith(root + "/dist/") and (
                path.endswith((".d.ts", ".js.map")) or relative.name in retained_contract_tests
            ):
                continue
            if root == "packages/map-delivery" and path.startswith(root + "/node_modules/pbf/"):
                continue
            require((context / relative).is_file(), "linked RockDev overlay would retain an old runtime file: " + path)


def verify_drawpile_payload(context, manifest, native):
    require(manifest["schemaVersion"] == "rockdev.drawpile-export-runtime-integrity.v1" and
            {item["name"] for item in manifest["files"]} == {"native-verifier-cli", "dprectool", "drawpile-cmd"} and
            len(manifest["files"]) == 3, "invalid retained Drawpile runtime manifest")
    binary = next(item for item in manifest["files"] if item["name"] == "native-verifier-cli")
    checked(context / "services/drawpile-export-worker/dist/native-verifier-cli.js", binary["sha256"])
    checked(context / "services/drawpile-export-worker/export-protocol-v1.json", manifest["protocolSha256"])
    return {"manifest": native, "protocol": manifest["protocolSha256"]}


def prior_build_attempt(root, plan, role, approved):
    require(not (root / (role + ".metadata.json")).exists(), "original plan already completed this role: " + role)
    launch = root / (role + ".build-launch.json")
    intent = root / (role + ".build-intent.json")
    if not launch.exists():
        require(not intent.exists() and not approved, "original plan has an unresolved launch intent")
        return None
    require(role == "rockdev-drawpile-revision" and approved, "role already has an unreviewed build attempt")
    attempt = json_file(launch, approved)
    require(attempt["tag"] == plan["tags"][role] and attempt["role"] == role and
            type(attempt["processId"]) is int and attempt["processId"] > 1, "interrupted build identity differs")
    try:
        running = Path(f"/proc/{attempt['processId']}/cmdline").read_bytes()
        require(attempt["tag"].encode() not in running, "interrupted role build is still running")
    except FileNotFoundError:
        pass
    return {"launchSha256": approved, "intentSha256": hashlib.sha256(checked(intent)).hexdigest() if intent.exists() else None,
            "originalTag": attempt["tag"], "processId": attempt["processId"]}


def amend_linked(args):
    root, out = absolute(args.plan), absolute(args.output)
    plan = json_file(root / "build-plan.json", args.approve)
    verify_plan_browser(plan)
    layout = json_file(absolute(args.inputs), args.approve_inputs)
    base_sha = match(DIGEST, layout["activeReleaseSha256"], "invalid signed baseline digest")
    if not args.offline:
        guard()
        active = CONFIG / "enabled-release-set.json"
        expected = CONFIG / "release-sets" / base_sha / "release.json"
        require(active.resolve(strict=True) == expected, "enabled signed release moved")
        old_release = json_file(expected, base_sha)
        for role in ROLES:
            app, _, image_key, _ = ROLES[role]
            service = next(item for item in old_release["services"] if item["name"] == app)
            image = next(item["reference"] for item in service["images"] if item["name"] == image_key)
            require(image == plan["bases"][role], "signed role base changed")
    contents = root / "context"
    verify_context(contents, plan["contextFiles"])
    completed = json_file(absolute(args.completed_receipt), args.approve_completed)
    preserved = verify_completed(root, plan, completed)
    base_roles = json_file(absolute(args.rockdev_inventory), args.approve_inventory)
    require(set(base_roles) == {"rockdev-api", "rockdev-drawpile-revision"}, "expected both RockDev runtime rosters")
    for role, paths in (("rockdev-api", ROCKDEV_API_ROOTS), ("rockdev-drawpile-revision", DRAWPILE_ROOTS)):
        check_rockdev_runtime_inventory(contents / role, paths, base_roles[role])
    rockdev_source = absolute(plan["repos"]["rockdev"])
    lock = json.loads(git(rockdev_source, "show", plan["sources"]["rockdev"]["commit"] + ":package-lock.json"))
    pbf = lock["packages"]["packages/map-delivery/node_modules/pbf"]
    nested_pbf = {"version": match(r"[0-9]+\.[0-9]+\.[0-9]+", pbf["version"], "invalid locked pbf version"),
                  "integrity": match(r"sha512-[A-Za-z0-9+/=]+", pbf["integrity"], "invalid locked pbf integrity")}
    native = json_file(absolute(args.native_manifest), args.approve_native)
    runtime = verify_drawpile_payload(contents / "rockdev-drawpile-revision", native, args.approve_native)
    prior_attempts = {}
    for role in LINKED_ROLES:
        previous = prior_build_attempt(root, plan, role,
                                       args.approve_interrupted if role == "rockdev-drawpile-revision" else None)
        if previous is not None:
            prior_attempts[role] = previous
            if not args.offline:
                status, digest = registry_head(previous["originalTag"])
                require(status == 404, f"interrupted tag is not absent ({status}, {digest}); reconcile before retry")
                previous["registryStatus"] = status
        require(plan["tags"][role].rsplit(":", 1)[0] == plan["bases"][role].split("@")[0],
                "linked build must reuse its existing registry repository")
    out.mkdir(mode=0o700)
    new_context = out / "context"
    new_context.mkdir()
    shutil.copyfile(HERE / "Dockerfile.linked-readers", new_context / "Dockerfile")
    commands, configs = {}, {}
    for role in LINKED_ROLES:
        if not args.offline:
            guard()
        shutil.copytree(contents / role, new_context / role)
        command = list(plan["commands"][role])
        require(command[:2] == [GUARD, "run"] and command[-1] == str(contents), "unexpected original build command")
        command[command.index("--metadata-file") + 1] = str(out / (role + ".metadata.json"))
        command[command.index("--expected-growth-gib") + 1] = "1"
        if role in WEB_ROLES:
            app = role.removesuffix("-web")
            config_dir = role + "-config"
            shutil.copytree(contents / config_dir, new_context / config_dir)
            nginx = new_context / config_dir / "nginx.conf"
            before = checked(nginx)
            web_root = isolated_web_root(plan, role)
            nginx.write_bytes(linked_nginx(app, before, web_root))
            paths = {f"{config_dir}/{entry.name}": hashlib.sha256(checked(entry)).hexdigest()
                     for entry in sorted((new_context / config_dir).iterdir())}
            configs[role] = {"nginxSha256": paths[f"{config_dir}/nginx.conf"],
                             "originalNginxSha256": hashlib.sha256(before).hexdigest(), "files": paths}
            command[-1:-1] = ["--build-arg", app.upper() + "_WEB_CONFIG_SHA256=" + configs[role]["nginxSha256"],
                               "--build-arg", app.upper() + "_WEB_ROOT=" + web_root]
        command[-1] = str(new_context)
        commands[role] = command
    new_files = context_digests(new_context)
    require(all(new_files.get(path) == digest for path, digest in plan["contextFiles"].items()
                if any(path.startswith(role + "/") for role in LINKED_ROLES)),
            "amended context did not preserve the qualified runtime bytes")
    amended = {**{key: plan[key] for key in ("sources", "receiptSha256", "packageSha256", "repos", "browserQualification")},
               "parentPlanRoot": str(root), "parentPlanSha256": args.approve, "layoutSha256": args.approve_inputs,
               "activeReleaseSha256": base_sha, "completedReceipt": completed, "completedImages": preserved,
               "nativeIntegrity": runtime, "nestedMapPbf": nested_pbf,
               "rockdevInventorySha256": args.approve_inventory, "priorAttempts": prior_attempts,
               "configs": configs, "commands": commands, "contextFiles": new_files}
    for key in ("bases", "tags", "overlays"):
        amended[key] = {role: plan[key][role] for role in LINKED_ROLES}
    write_json(out / "build-plan.json", amended)


def context_digests(directory):
    actual = {}
    for entry in sorted(directory.rglob("*")):
        require(not entry.is_symlink() and (entry.is_dir() or entry.is_file()), "build context has a special file")
        if entry.is_file():
            with entry.open("rb") as data:
                actual[entry.relative_to(directory).as_posix()] = hashlib.file_digest(data, "sha256").hexdigest()
    return actual


def verify_context(directory, expected):
    require(context_digests(directory) == expected, "build context changed after the plan was reviewed")


def registry_head(reference):
    registry = "169.254.74.1"
    host_port = 5055
    credentials = Path("/etc/docker/certs.d") / f"{registry}:{host_port}"
    context = ssl.create_default_context(cafile=str(credentials / "ca.crt"))
    context.load_cert_chain(str(credentials / "client.cert"), str(credentials / "client.key"))
    source = reference.split("/", 1)[1]
    separator = "@" if "@" in source else ":"
    repository, tag = source.rsplit(separator, 1)
    require(not any(part in {"", ".", ".."} for part in repository.split("/")), "unsafe registry repository")
    accept = "application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, " \
             "application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.docker.distribution.manifest.v2+json"
    connection = http.client.HTTPSConnection(registry, host_port, timeout=8, context=context)
    try:
        connection.request("HEAD", f"/v2/{repository}/manifests/{tag}", headers={"Accept": accept})
        response = connection.getresponse()
        return response.status, response.getheader("Docker-Content-Digest")
    finally:
        connection.close()


def build(args):
    root = absolute(args.plan)
    plan = json_file(root / "build-plan.json", args.approve)
    verify_plan_browser(plan)
    require(args.role in plan["commands"], "role is outside this build plan")
    guard()
    verify_context(root / "context", plan["contextFiles"])
    metadata = root / (args.role + ".metadata.json")
    require(not metadata.exists(), "build metadata exists; reconcile the attempted image")
    tag = plan["tags"][args.role]
    base = plan["bases"][args.role]
    require(registry_head(base) == (200, base.rsplit("@", 1)[1]), "retained base manifest is unavailable")
    require(registry_head(tag)[0] == 404, "candidate tag exists or registry absence was not proved")
    command = plan["commands"][args.role]
    require(command[:2] == [GUARD, "run"] and ["docker", "buildx", "build", "--builder", "topomare-guarded"] ==
            command[command.index("--") + 1:command.index("--") + 6], "build does not use the guarded shared builder")
    receipt = root / (args.role + ".build-launch.json")
    intent = {"tag": tag, "role": args.role, "approvedPlanSha256": args.approve}
    write_json(root / (args.role + ".build-intent.json"), intent)
    with subprocess.Popen(command, start_new_session=True) as process:
        try:
            write_json(receipt, {**intent, "processId": process.pid})
            require(process.wait(timeout=240) == 0, "guarded build failed; reconcile any published digest")
        except (KeyboardInterrupt, OSError, subprocess.TimeoutExpired):
            if process.poll() is None:
                for sig, timeout in ((signal.SIGINT, 40), (signal.SIGTERM, 5), (signal.SIGKILL, 5)):
                    os.killpg(process.pid, sig)
                    try:
                        process.wait(timeout=timeout)
                        break
                    except subprocess.TimeoutExpired:
                        continue
            raise


def extract_digest(root, plan, role):
    metadata = json_file(root / (role + ".metadata.json"))
    digest = match(r"sha256:" + DIGEST, metadata.get("containerimage.digest"), "build returned no immutable digest")
    return plan["tags"][role].rsplit(":", 1)[0] + "@" + digest


def image_labels(image):
    return json.loads(call(["docker", "image", "inspect", "--format", "{{json .Config.Labels}}", image]))


def verify_catalog_api_runtime(image, name):
    probe = """import {access} from 'node:fs/promises';
const expected='/app/services/api/qualified-guidebook-map';
if(process.env.ROCKDB_GUIDEBOOK_MAP_ROOT!==expected) process.exit(5);
await access(expected+'/guidebook-map.html');
await import('/app/packages/contracts/dist/index.js');
await import('/app/node_modules/@topomare/rockexplorer/dist/climbing/learning.js');"""
    call(["docker", "run", "--rm", "--name", name, "--pull", "never", "--network", "none", "--read-only",
          "--cgroup-parent", "topomare-work-light.slice", "--cpu-shares", "128", "--memory", "256m",
          "--memory-swap", "256m", "--pids-limit", "32", "--entrypoint", "node", image,
          "--input-type=module", "-e", probe], timeout=30)


def verify_linked_web(role, image, plan, name):
    web_root = isolated_web_root(plan, role)
    targets = {"/etc/nginx/conf.d/default.conf": plan["configs"][role]["nginxSha256"],
               web_root + "/index.html": plan["contextFiles"][role + "/dist/index.html"]}
    if role == "rockdev-web":
        targets[web_root + "/sw.js"] = plan["contextFiles"][role + "/dist/sw.js"]
        targets[web_root + "/drawpile-auth/index.html"] = \
            plan["contextFiles"][role + "/dist/drawpile-auth/index.html"]
        targets["/etc/nginx/rockdev-isolation-headers.inc"] = \
            plan["contextFiles"]["rockdev-web-config/nginx-isolation-headers.inc"]
        targets["/etc/nginx/conf.d/explorer-provider.conf"] = \
            plan["contextFiles"]["rockdev-web-config/explorer-provider.nginx.conf"]
    output = call(["docker", "run", "--rm", "--name", name, "--pull", "never", "--network", "none", "--read-only",
                   "--cgroup-parent", "topomare-work-light.slice", "--cpu-shares", "128", "--memory", "64m",
                   "--memory-swap", "64m", "--pids-limit", "16", "--entrypoint", "/bin/sh", image,
                   "-c", 'exec sha256sum "$@"', "reader-check", *targets], timeout=20)
    readback = {path: digest for digest, path in (line.split(None, 1) for line in output.decode().splitlines())}
    require(readback == targets, "linked web runtime differs from its admitted nginx configuration or static shell")


def verify_linked_rockdev_api(image, name, nested_pbf):
    probe = f"""import {{createRequire}} from 'node:module';
import {{readFile}} from 'node:fs/promises';
const expected='/app/packages/map-delivery/node_modules/pbf/';
const require=createRequire('/app/packages/map-delivery/package.json');
if(!require.resolve('pbf').startsWith(expected)) process.exit(5);
const pkg=JSON.parse(await readFile(expected+'package.json','utf8'));
if(pkg.version!=={json.dumps(nested_pbf["version"])}) process.exit(5);
await import('/app/ops/production/verify-api-release.mjs');"""
    call(["docker", "run", "--rm", "--name", name, "--pull", "never", "--network", "none", "--read-only",
          "--cgroup-parent", "topomare-work-light.slice", "--cpu-shares", "128", "--memory", "256m",
          "--memory-swap", "256m", "--pids-limit", "32", "--entrypoint", "node", image,
          "--input-type=module", "-e", probe], timeout=30)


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
 await fs.access('/app/services/drawpile-export-worker/dist/native-verifier-cli.js',1);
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


def compose(project, runtime, release):
    return ["docker", "compose", "--project-name", project["name"], "--project-directory", project["directory"],
            "--env-file", str(runtime), "--env-file", str(release),
            *[value for path in project["files"] for value in ("--file", path)]]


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
    return compose_model


def environment_values(raw):
    values = {}
    for line in raw.decode("utf8").splitlines():
        if line.strip() and not line.lstrip().startswith("#"):
            name, sep, value = line.partition("=")
            require(sep and re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", name) and name not in values,
                    "invalid or duplicate environment entry")
            values[name] = value
    return values


def require_native_runtime(raw, hashes):
    values = environment_values(raw)
    require(values.get("ROCKDEV_DRAWPILE_EXPORT_NATIVE_SHA256") == hashes["manifest"] and
            values.get("ROCKDEV_DRAWPILE_EXPORT_PROTOCOL_SHA256") == hashes["protocol"],
            "candidate Drawpile integrity differs from approved runtime.env; signed runtime override is required")


def reviewed_linked_plan(root, plan, args):
    require(bool(args.amended_plan) == bool(args.approve_amended), "linked plan and its approval are both required")
    if not args.amended_plan:
        return None, None
    linked_root = absolute(args.amended_plan)
    linked = json_file(linked_root / "build-plan.json", args.approve_amended)
    require(linked["parentPlanRoot"] == str(root) and linked["parentPlanSha256"] == args.approve and
            linked["layoutSha256"] == hashlib.sha256(checked(absolute(args.inputs))).hexdigest(),
            "linked amendment no longer describes the reviewed release")
    for key in ("sources", "receiptSha256", "packageSha256", "repos", "browserQualification"):
        require(linked[key] == plan[key], "linked amendment changed the approved release")
    for key in ("bases", "tags", "overlays"):
        require(linked[key] == {role: plan[key][role] for role in LINKED_ROLES}, "linked role identity changed")
    require(verify_completed(root, plan, linked["completedReceipt"]) == linked["completedImages"], "completed roles changed")
    for role in LINKED_ROLES:
        require(not (root / (role + ".metadata.json")).exists(), "superseded role plan was also executed")
    return linked_root, linked


def stage(args):
    root = absolute(args.plan)
    plan = json_file(root / "build-plan.json", args.approve)
    verify_plan_browser(plan)
    layout = json_file(absolute(args.inputs))
    require(set(layout) == {"activeReleaseSha256", "projects"} and set(layout["projects"]) == {"rockdb", "rockdev"},
            "expected one active release and both Compose projects")
    base_sha = match(DIGEST, layout["activeReleaseSha256"], "invalid active release pin")
    base_dir = CONFIG / "release-sets" / base_sha
    active = CONFIG / "enabled-release-set.json"
    require(active.resolve(strict=True) == base_dir / "release.json", "enabled signed release moved")
    checked(base_dir / "release.json", base_sha)
    linked_root, amendment = reviewed_linked_plan(root, plan, args)
    images = {}
    for role, (app, _, _, _) in ROLES.items():
        linked = amendment is not None and role in LINKED_ROLES
        image = extract_digest(linked_root if linked else root, amendment if linked else plan, role)
        match(IMAGE, image, "unqualified output image")
        labels = image_labels(image)
        require(labels.get("org.opencontainers.image.revision") == plan["sources"][app]["commit"] and
                labels.get("de.topomare.source.tree") == plan["sources"][app]["tree"] and
                labels.get("de.topomare.rockexplorer.package.sha256") == plan["packageSha256"] and
                labels.get("de.topomare.reader-overlay.sha256") == plan["overlays"][role]["sha256"] and
                labels.get("de.topomare.reader-overlay.base") == plan["bases"][role], "candidate image label mismatch")
        if linked and role in WEB_ROLES:
            require(labels.get("de.topomare.reader-overlay.config-sha256") == amendment["configs"][role]["nginxSha256"],
                    "candidate web image has the wrong isolated nginx configuration")
        images[role] = image
    guard()
    verify_catalog_api_runtime(images["rockdb-api"], "reader-catalog-inspect-" + args.approve[:16])
    probe_name = "reader-drawpile-inspect-" + args.approve[:16]
    hashes = native_binding(images["rockdev-drawpile-revision"], probe_name)
    for digest in hashes.values():
        match(DIGEST, digest, "invalid Drawpile integrity digest")
    if amendment is not None:
        require(hashes == amendment["nativeIntegrity"], "actual linked Drawpile integrity changed")
        for role in WEB_ROLES:
            guard()
            verify_linked_web(role, images[role], amendment, "reader-" + role + "-" + args.approve_amended[:16])
        guard()
        verify_linked_rockdev_api(images["rockdev-api"], "reader-rockdev-inspect-" + args.approve[:16], amendment["nestedMapPbf"])
    write_json(root / "candidate-image-readback.json", {"images": images, "nativeIntegrity": hashes, "nativeProbeName": probe_name}, reuse=True)
    projects = {}
    for name, entry in layout["projects"].items():
        release = base_dir / "environments" / (name + ".env")
        require((CONFIG / name / "release.env").resolve(strict=True) == release, name + " active release environment moved")
        raw = checked(release, entry["releaseEnvironmentSha256"])
        runtime = CONFIG / name / "runtime.env"
        runtime_raw = checked(runtime, entry["runtimeSha256"])
        require(not environment_values(raw).keys() & environment_values(runtime_raw).keys(),
                name + " release variables already exist in runtime.env")
        if name == "rockdev":
            require_native_runtime(runtime_raw, hashes)
        directory = str(absolute(entry["directory"]))
        files = [str(absolute(path)) for path in entry["files"]]
        require(files and len(files) == len(set(files)) and len(files) <= 16, "invalid exact Compose file list")
        project = {"name": name, "directory": directory, "files": files, "composeSha256": {
            path: hashlib.sha256(checked(Path(path), limit=1024 * 1024)).hexdigest() for path in files}}
        changes = {key: images[role] for role, (app, _, key, _) in ROLES.items() if app == name}
        require(all(environment_values(raw).get(key) == plan["bases"][role]
                    for role, (app, _, key, _) in ROLES.items() if app == name), name + " changed base image")
        updated = replace_env(raw, changes)
        repo = absolute(plan["repos"][name])
        require(git(repo, "rev-parse", "HEAD").decode().strip() == plan["sources"][name]["commit"] and
                not git(repo, "status", "--porcelain", "--untracked-files=no"), "the accepted source checkout changed")
        with tempfile.TemporaryDirectory(prefix="reader-validator-", dir=root) as temporary:
            candidate_release = Path(temporary) / "release.env"
            combined = Path(temporary) / "validator.env"
            write_new(candidate_release, updated)
            write_new(combined, runtime_raw.rstrip(b"\r\n") + b"\n" + updated)
            inspect = ["--profile", "*", "config", "--format", "json"]
            before = json.loads(call(compose(project, runtime, release) + inspect))
            after = json.loads(call(compose(project, runtime, candidate_release) + inspect))
            require(normalize(before, name, plan["bases"]) == normalize(after, name, images),
                    "rendered stack changed beyond the reviewed reader roles")
            call(["node", "ops/production/validate-deployment.mjs", "release", "--env", str(combined)], cwd=repo, timeout=90)
        projects[name] = {**project, "runtimeSha256": entry["runtimeSha256"],
                          "releaseEnvironmentSha256": entry["releaseEnvironmentSha256"]}
    require(active.resolve(strict=True) == base_dir / "release.json", "enabled signed release moved during preflight")
    readback = {"format": "rocksuite.signed-reader-candidate.v1", "activeReleaseSha256": base_sha, "projects": projects,
        "before": plan["bases"], "after": images, "sources": plan["sources"], "packageSha256": plan["packageSha256"],
        "nativeIntegrity": hashes, "imageEvidenceSha256": hashlib.sha256(checked(root / "candidate-image-readback.json")).hexdigest(),
        "buildPlanSha256": args.approve, "browserQualification": plan["browserQualification"]}
    if amendment is not None:
        readback["linkedPlanSha256"] = args.approve_amended
    write_json(root / "signed-handoff.json", readback, reuse=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--inputs", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--offline", action="store_true", help="prepare artifact files on a workstation without the host pressure guard")
    for operation in ("build", "amend-linked", "stage"):
        p = sub.add_parser(operation)
        p.add_argument("--plan", required=True)
        p.add_argument("--approve", required=True)
        if operation == "build":
            p.add_argument("--role", choices=ROLES, required=True)
        if operation in ("stage", "amend-linked"):
            p.add_argument("--inputs", required=True)
        if operation == "stage":
            p.add_argument("--amended-plan")
            p.add_argument("--approve-amended")
        if operation == "amend-linked":
            for value in ("output", "approve-inputs", "completed-receipt", "approve-completed", "rockdev-inventory",
                          "approve-inventory", "native-manifest", "approve-native"):
                p.add_argument("--" + value, required=True)
            p.add_argument("--approve-interrupted")
            p.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    action = {"prepare": prepare, "build": build, "amend-linked": amend_linked, "stage": stage}[args.operation]
    try:
        action(args)
    except (ValueError, KeyError, TypeError, subprocess.TimeoutExpired, OSError, http.client.HTTPException, tarfile.TarError) as error:
        parser.exit(1, f"reader deployment blocked: {error}\n")


if __name__ == "__main__":
    main()
