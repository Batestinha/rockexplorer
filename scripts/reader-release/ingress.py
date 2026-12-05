#!/usr/bin/env python3
"""Receive a reviewed Actions artifact and the two exact stock release sources."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import resource
import shutil
import signal
import subprocess
import sys
import time
import zipfile

from deploy import (ROLES, COMMIT, DIGEST, IMAGE, absolute, checked, file_open, guard, json_file,
                    match, require, stable_file, write_json, browser_specs, browser_report, browser_qualification)

CAP = 768 * 1024 * 1024
CHUNK = 1024 * 1024
ROCKSUITE = {app: "https://github.com/Batestinha/" + app for app in ("rockdb", "rockdev")}
OPTIONAL = {"rockdev-web-validation.json", "rockdev-cesium-validation.txt"}


def private(path):
    path = absolute(path)
    metadata = path.stat()
    require(path.is_dir() and metadata.st_uid == os.geteuid() and metadata.st_mode & 0o077 == 0,
            "staging parent must be owned by this operator and private")
    return path


def stream(source, output, size, expected=None, *, check_guard=True):
    require(type(size) is int and 0 < size <= CAP, "invalid declared input size")
    digest = hashlib.sha256()
    remaining = size
    until_check = 0
    while remaining:
        if check_guard and until_check <= 0:
            guard()
            until_check = 16 * CHUNK
        data = source.read(min(remaining, CHUNK))
        require(data, "input ended before its declared length")
        output.write(data)
        digest.update(data)
        remaining -= len(data)
        until_check -= len(data)
    require(source.read(1) == b"", "input exceeds its declared length")
    if expected is not None:
        require(digest.hexdigest() == match(DIGEST, expected, "invalid input digest"), "input SHA-256 differs")
    output.flush()
    os.fsync(output.fileno())
    return digest.hexdigest()


def receive(args):
    output = absolute(args.output)
    private(output.parent)
    require(not output.exists(), "archive already exists")
    partial = output.with_name(output.name + ".incoming")
    with partial.open("xb") as target:
        try:
            os.chmod(partial, 0o600)
            stream(sys.stdin.buffer, target, args.bytes, args.sha256)
            require(zipfile.is_zipfile(partial), "accepted artifact is not a ZIP")
            os.link(partial, output)
        finally:
            partial.unlink()
    print(json.dumps({"archive": str(output), "bytes": args.bytes, "sha256": args.sha256}))


def accepted_receipt(raw, sha, run, attempt):
    require(hashlib.sha256(raw).hexdigest() == match(DIGEST, sha, "invalid receipt digest"), "accepted receipt SHA-256 differs")
    receipt = json.loads(raw)
    require(receipt["format"] == "rocksuite.reader-release.v1" and receipt["run"]["id"] == run and
            receipt["run"]["attempt"] == attempt, "accepted Actions run or attempt differs")
    return receipt


def unpack(args):
    archive = absolute(args.archive)
    output = absolute(args.output)
    private(output.parent)
    require(not output.exists(), "expanded artifact already exists")
    pending = output.with_name(output.name + ".incoming")
    data, identity = file_open(archive, CAP)
    with data, zipfile.ZipFile(data) as zipped:
        members = {member.filename: member for member in zipped.infolist()}
        require(len(members) == len(zipped.infolist()) and "receipt.json" in members and
                0 < members["receipt.json"].file_size <= 64 * 1024, "ambiguous or oversized Actions ZIP manifest")
        receipt_bytes = zipped.read("receipt.json")
        manifest = accepted_receipt(receipt_bytes, args.receipt_sha256, args.run, args.attempt)
        roles = {entry["filename"]: entry for entry in manifest["overlays"]}
        expect = {role + ".tar" for role in ROLES}
        require(set(roles) == expect and len(manifest["overlays"]) == len(expect), "accepted artifact is missing the reviewed role set")
        version, _, reports = browser_specs(manifest)
        required = expect | {"receipt.json"} | reports.keys()
        require(required <= members.keys() <= required | OPTIONAL, "unexpected artifact members")
        require(sum(member.file_size for member in members.values()) <= CAP, "artifact expansion exceeds its cap")
        for name, spec in reports.items():
            require(members[name].file_size == spec["bytes"], "browser report length differs")
            browser_report(zipped.read(name), spec, name, version)
        pending.mkdir(mode=0o700)
        try:
            for name in sorted(members):
                target = pending / name
                target.parent.mkdir(parents=True, exist_ok=True)
                member = members[name]
                expected = roles[name]["sha256"] if name in roles else (
                    reports[name]["sha256"] if name in reports else
                    args.receipt_sha256 if name == "receipt.json" else None)
                if name in roles:
                    require(member.file_size == roles[name]["bytes"], "role ZIP member differs from the accepted length")
                if name in OPTIONAL:
                    require(member.file_size <= 64 * 1024, "validation evidence is unexpectedly large")
                require(not member.is_dir() and (member.external_attr >> 16) & 0o170000 in (0, 0o100000),
                        "nonregular artifact member")
                with zipped.open(member) as source, target.open("xb") as sink:
                    os.chmod(target, 0o600)
                    stream(source, sink, member.file_size, expected)
            stable_file(data, identity)
            require(not output.exists(), "expanded artifact destination changed")
            pending.rename(output)
        finally:
            if pending.exists():
                shutil.rmtree(pending)
    print(json.dumps({"artifacts": str(output), "run": args.run, "attempt": args.attempt, "receiptSha256": args.receipt_sha256}))


def git(directory, *arguments, guarded=False):
    args = ["git", "-c", "core.hooksPath=/dev/null", "-c", "protocol.file.allow=never",
            "-C", str(directory), *arguments]
    env = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL="/dev/null", GIT_CONFIG_SYSTEM="/dev/null", GIT_TERMINAL_PROMPT="0")
    if not guarded:
        return subprocess.check_output(args, env=env, timeout=30).decode().strip()
    guard()
    started = time.monotonic()
    def limits():
        resource.setrlimit(resource.RLIMIT_FSIZE, (512 * CHUNK, 512 * CHUNK))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    with subprocess.Popen(args, env=env, start_new_session=True, preexec_fn=limits) as process:
        print(json.dumps({"pid": process.pid, "gitAction": arguments[0], "checkout": str(directory)}), flush=True)
        try:
            while process.poll() is None:
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    require(time.monotonic() - started < 180, "source checkout exceeded its wall-clock cap")
                    guard()
            require(process.returncode == 0, "source checkout command failed")
        except (ValueError, OSError, KeyboardInterrupt):
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGINT)
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=8)
            raise
    return None


def verify_checkout(directory, app, source):
    require(git(directory, "remote", "get-url", "origin") == ROCKSUITE[app] and
            git(directory, "rev-parse", "HEAD^{commit}") == source["commit"] and
            git(directory, "rev-parse", "HEAD^{tree}") == source["tree"] and
            not git(directory, "status", "--porcelain=v1", "--untracked-files=all"),
            "source checkout origin, identity or cleanliness differs")


def checkout(args):
    output = private(args.sources_root)
    manifest = json_file(absolute(args.receipt), args.receipt_sha256)
    browser_qualification(absolute(args.receipt), args.receipt_sha256)
    require(manifest["format"] == "rocksuite.reader-release.v1", "unknown accepted reader receipt")
    source = manifest["sources"][args.app]
    commit = match(COMMIT, source["commit"], "invalid input commit")
    match(COMMIT, source["tree"], "invalid input tree")
    target = output / args.app
    if target.exists():
        verify_checkout(absolute(target), args.app, source)
        return
    work = target.with_name("." + target.name + "-incoming")
    work.mkdir(mode=0o700)
    try:
        git(work, "init", "-q")
        git(work, "remote", "add", "origin", ROCKSUITE[args.app])
        git(work, "fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules", "origin", commit, guarded=True)
        git(work, "checkout", "--quiet", "--no-recurse-submodules", "--detach", commit, guarded=True)
        verify_checkout(work, args.app, source)
        require(not target.exists(), "release source destination changed")
        work.rename(target)
    finally:
        if work.exists():
            shutil.rmtree(work)
    print(json.dumps({"app": args.app, "checkout": str(target), "commit": commit, "tree": source["tree"]}))


def inputs(args):
    artifacts = absolute(args.artifacts)
    sources = private(args.sources_root)
    receipt = json_file(artifacts / "receipt.json", args.receipt_sha256)
    browser_qualification(artifacts / "receipt.json", args.receipt_sha256)
    require(receipt["format"] == "rocksuite.reader-release.v1", "unknown accepted reader receipt")
    for app in ROCKSUITE:
        verify_checkout(absolute(sources / app), app, receipt["sources"][app])
    bases = json_file(absolute(args.bases), args.approve_bases)
    require(set(bases) == set(ROLES), "expected exact six retained image references")
    output = absolute(args.output)
    private(output.parent)
    inventory = absolute(args.api_inventory)
    checked(inventory, args.approve_inventory)
    write_json(output, {"artifacts": str(artifacts), "receiptSha256": args.receipt_sha256,
        "runId": receipt["run"]["id"], "attempt": receipt["run"]["attempt"], "workflowCommit": receipt["run"]["workflowCommit"],
        "commits": {name: source["commit"] for name, source in receipt["sources"].items()},
        "repos": {app: str(sources / app) for app in ROCKSUITE}, "packageSha256": receipt["pins"]["rockdb"]["sha256"],
        "outputRepositories": {role: match(IMAGE, base, "mutable retained image").split("@", 1)[0] for role, base in bases.items()},
        "bases": bases, "rockdbApiInventory": {"path": str(inventory), "sha256": args.approve_inventory, "baseImage": bases["rockdb-api"]}})
    print(json.dumps({"inputs": str(output), "sha256": hashlib.sha256(checked(output)).hexdigest()}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    for name, opts in (
        ("receive", ("output", "sha256")),
        ("unpack", ("archive", "output", "receipt-sha256", "run", "attempt")),
        ("checkout", ("sources-root", "receipt", "receipt-sha256")),
        ("inputs", ("artifacts", "sources-root", "receipt-sha256", "bases", "approve-bases",
                    "api-inventory", "approve-inventory", "output")),
    ):
        mode = modes.add_parser(name)
        for option in opts:
            mode.add_argument("--" + option, required=True)
        if name == "receive":
            mode.add_argument("--bytes", required=True, type=int)
        if name == "checkout":
            mode.add_argument("--app", choices=ROCKSUITE, required=True)
    args = parser.parse_args()
    action = {"receive": receive, "unpack": unpack, "checkout": checkout, "inputs": inputs}[args.mode]
    try:
        action(args)
    except (ValueError, KeyError, TypeError, OSError, zipfile.BadZipFile, subprocess.SubprocessError) as error:
        parser.exit(1, f"reader intake blocked: {error}\n")


if __name__ == "__main__":
    main()
