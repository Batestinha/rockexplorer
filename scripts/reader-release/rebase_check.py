"""Registry-only image composition with a bounded in-memory Distribution peer."""
import copy
import gzip
import hashlib
import io
import tarfile
import unittest
from unittest.mock import patch

from registry_layer_rebase import (OCI_MANIFEST, DOCKER_MANIFEST, OCI_INDEX, DOCKER_INDEX, GZIP_LAYER, CONFIG,
    PLATFORM, Registry, assemble, compose_rebase, descriptor, digest, encoded, verify_overlay_layer)

REPO = "topomare/qualified-reader-fixture"
PREFIX = "169.254.74.1:5055/" + REPO
PATH = "usr/share/nginx/qualified-reader/index.html"
CONTENT = b"<html>Hosted exact reader fixture</html>"
EXPECTED = {PATH: {"bytes": len(CONTENT), "sha256": digest(CONTENT).split(":")[1], "mode": 0o644}}
WITNESS = {"de.topomare.reader-layer.identity": "fixture", "de.topomare.reader-layer.role": "rockdb-web"}
LABELS = {"org.opencontainers.image.revision": "reviewed-app", "de.topomare.reader-overlay.sha256": "accepted-bytes"}


def scratch_tar(contents=CONTENT, name=PATH, mode=0o644, additional=None):
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w") as archive:
        for directory in list(__import__("pathlib").PurePosixPath(PATH).parents)[-2::-1]:
            entry = tarfile.TarInfo(directory.as_posix())
            entry.type = tarfile.DIRTYPE
            entry.mode = 0o755
            archive.addfile(entry)
        for path, data in [(name, contents)] + ([additional] if additional else []):
            entry = tarfile.TarInfo(path)
            entry.mode = mode
            entry.size = len(data)
            archive.addfile(entry, io.BytesIO(data))
    return raw.getvalue()


class FakeRegistry:
    def __init__(self, base_kind=OCI_MANIFEST, base_index=True):
        self.tags = {}
        self.manifests = {}
        self.configs = {}
        self.layer_data = {}
        self.layers = set()
        self.writes = []
        self.downloads = []
        runtime = {"Entrypoint": ["/usr/sbin/nginx"], "Cmd": ["-g", "daemon off;"], "User": "101:101",
            "Env": ["A=one", "B=two"], "StopSignal": "SIGQUIT", "Volumes": {"/maps": {}}, "WorkingDir": "/app",
            "ExposedPorts": {"8080/tcp": {}}, "Healthcheck": {"Test": ["CMD", "wget", "http://127.0.0.1:8080/health/live"]},
            "Labels": {"org.opencontainers.image.revision": "retained", "keep": "owner-scope"}}
        self.base_config = {**PLATFORM, "created": "2026-01-01T00:00:00Z", "config": runtime,
            "rootfs": {"type": "layers", "diff_ids": [digest(b"base-plain")]},
            "history": [{"empty_layer": True, "created_by": "base metadata"}, {"created_by": "legacy base layer"}]}
        self.base_layer = descriptor(GZIP_LAYER[base_kind], b"retained-layer-present-without-get")
        self.layers.add(self.base_layer["digest"])
        self.leaf = self.add_manifest(base_kind, self.base_config, [self.base_layer])
        self.base = self.leaf
        if base_index:
            index_kind = OCI_INDEX if base_kind == OCI_MANIFEST else DOCKER_INDEX
            selected = {**descriptor(base_kind, encoded(self.manifests[self.leaf])), "platform": PLATFORM}
            provenance = {"mediaType": OCI_MANIFEST, "digest": digest(b"retained attest manifest"), "size": 20,
                          "platform": {"architecture": "unknown", "os": "unknown"},
                          "annotations": {"vnd.docker.reference.type": "attestation-manifest",
                                          "vnd.docker.reference.digest": self.leaf}}
            self.base = self.manifest({"mediaType": index_kind, "schemaVersion": 2, "manifests": [selected, provenance]})
        self.set_overlay(scratch_tar())

    def manifest(self, value):
        name = digest(encoded(value))
        self.manifests[name] = value
        return name

    def add_manifest(self, kind, config, layers):
        cfg = descriptor(CONFIG[kind], encoded(config))
        self.configs[cfg["digest"]] = config
        return self.manifest({"mediaType": kind, "schemaVersion": 2, "config": cfg, "layers": layers})

    def set_overlay(self, raw):
        layer_raw = gzip.compress(raw, mtime=0)
        layer = descriptor(GZIP_LAYER[OCI_MANIFEST], layer_raw)
        self.layer_data[layer["digest"]] = layer_raw
        self.scratch_config = {**PLATFORM, "config": {"Labels": WITNESS, "WorkingDir": "/",
                               "Env": ["PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"]},
                               "rootfs": {"type": "layers", "diff_ids": [digest(raw)]},
                               "history": [{"created_by": "COPY --link --chown=0:0 layer/ / # buildkit"}]}
        self.scratch = self.add_manifest(OCI_MANIFEST, self.scratch_config, [layer])
        self.tags["reader-layer-fixture"] = self.scratch

    def head_manifest(self, repo, name):
        assert repo == REPO
        if name.startswith("sha256:"):
            return name if name in self.manifests else None
        return self.tags.get(name)

    def read_manifest(self, repo, name, expected=None):
        value = self.manifests[name]
        if expected:
            assert len(encoded(value)) == expected["size"]
        return value

    def head_blob(self, repo, entry):
        return entry["digest"] in self.layers or entry["digest"] in self.configs

    def read_config(self, repo, entry):
        assert entry["mediaType"] in CONFIG.values()
        return self.configs[entry["digest"]]

    def read_overlay_layer(self, repo, entry):
        self.downloads.append(entry["digest"])
        assert entry["digest"] not in self.layers, "an ancestor layer must never be downloaded"
        return io.BytesIO(self.layer_data[entry["digest"]])

    def upload_config(self, repo, entry, raw):
        assert digest(raw) == entry["digest"]
        import json
        self.configs[entry["digest"]] = json.loads(raw)
        self.writes.append(entry["digest"])

    def publish_manifest(self, repo, name, kind, raw):
        import json
        val = json.loads(raw)
        assert val["mediaType"] == kind
        sha = self.manifest(val)
        if not name.startswith("sha256:"):
            self.tags[name] = sha
        self.writes.append(name)

    def compose(self):
        return compose_rebase(self, base=PREFIX + "@" + self.base, scratch_tag=PREFIX + ":reader-layer-fixture",
                              target=PREFIX + ":reviewed-readers", scratch_labels=WITNESS, artifact_labels=LABELS,
                              files=EXPECTED)


class RegistryRebaseCheck(unittest.TestCase):
    def test_oci_and_docker_preserve_effective_config_layer_order_and_history(self):
        for kind in (OCI_MANIFEST, DOCKER_MANIFEST):
            for idx in (True, False):
                with self.subTest(kind=kind, index=idx):
                    peer = FakeRegistry(kind, idx)
                    proof = peer.compose()
                    leaf = peer.manifests[proof["runtimeManifestDigest"]]
                    self.assertEqual(leaf["mediaType"], kind)
                    self.assertEqual(leaf["layers"][0], peer.base_layer)
                    self.assertEqual(leaf["layers"][1]["mediaType"], GZIP_LAYER[kind])
                    config = peer.configs[leaf["config"]["digest"]]
                    effective = copy.deepcopy(peer.base_config["config"])
                    effective["Labels"].update(LABELS)
                    self.assertEqual(config["config"], effective)
                    self.assertEqual(config["history"], peer.base_config["history"] + peer.scratch_config["history"])
                    self.assertEqual(config["rootfs"]["diff_ids"], peer.base_config["rootfs"]["diff_ids"] +
                                     peer.scratch_config["rootfs"]["diff_ids"])
                    self.assertEqual(peer.downloads, [proof["scratchLayerDigest"]])
                    writes = list(peer.writes)
                    self.assertTrue(peer.compose()["reused"])
                    self.assertEqual(peer.writes, writes)

    def test_conflicting_candidate_alias_remains_unchanged(self):
        peer = FakeRegistry()
        peer.tags["reviewed-readers"] = peer.base
        with self.assertRaisesRegex(ValueError, "pre-existing candidate tag differs"):
            peer.compose()
        self.assertEqual(peer.tags["reviewed-readers"], peer.base)
        self.assertFalse(peer.writes)

    def test_rejects_unexpected_platform_and_overlay_provenance(self):
        peer = FakeRegistry()
        peer.manifests[peer.base]["manifests"][1]["annotations"] = {}
        with self.assertRaisesRegex(ValueError, "unrecognized provenance"):
            peer.compose()
        self.assertFalse(peer.writes)
        peer = FakeRegistry()
        peer.scratch_config["architecture"] = "arm64"
        with self.assertRaisesRegex(ValueError, "unsupported runtime platform"):
            peer.compose()
        self.assertFalse(peer.writes)

    def test_retained_long_history_preserved_and_bounded(self):
        peer = FakeRegistry(base_index=False)
        peer.base_config["history"].extend({"empty_layer": True, "created_by": f"prior release label {i}"} for i in range(360))
        result = peer.compose()
        selected = peer.manifests[result["runtimeManifestDigest"]]
        config = peer.configs[selected["config"]["digest"]]
        self.assertEqual(len(config["history"]), 363)
        self.assertEqual(config["history"][:-1], peer.base_config["history"])
        peer = FakeRegistry(base_index=False)
        peer.base_config["history"].extend({"empty_layer": True} for _ in range(511))
        with self.assertRaisesRegex(ValueError, "history disagree"):
            peer.compose()
        self.assertEqual(peer.writes, [])

    def test_scratch_default_workdir_is_not_transferred_and_nondefault_is_refused(self):
        peer = FakeRegistry()
        result = peer.compose()
        selected = peer.manifests[result["runtimeManifestDigest"]]
        self.assertEqual(peer.configs[selected["config"]["digest"]]["config"]["WorkingDir"], "/app")
        peer = FakeRegistry()
        peer.scratch_config["config"]["WorkingDir"] = "/unexpected"
        with self.assertRaisesRegex(ValueError, "unexpected runtime configuration"):
            peer.compose()
        self.assertEqual(peer.writes, [])

    def test_rejects_unsupported_scratch_runtime_and_missing_ancestor(self):
        peer = FakeRegistry()
        peer.scratch_config["config"]["Entrypoint"] = ["/bin/sh"]
        with self.assertRaisesRegex(ValueError, "unexpected runtime configuration"):
            peer.compose()
        peer = FakeRegistry()
        peer.scratch_config["history"][0]["created_by"] = "RUN unexpected"
        with self.assertRaisesRegex(ValueError, "unexpected filesystem build history"):
            peer.compose()
        peer = FakeRegistry()
        peer.layers.clear()
        with self.assertRaisesRegex(ValueError, "retained base layers are absent"):
            peer.compose()
        self.assertFalse(peer.writes)

    def test_overlay_scope_and_content_must_be_verified_before_any_publish(self):
        for raw in [scratch_tar(contents=b"Different bytes from trusted archive"), scratch_tar(mode=0o777),
                    scratch_tar(name="../escape"), scratch_tar(additional=(PATH, CONTENT))]:
            with self.subTest(malformed_size=len(raw)):
                peer = FakeRegistry()
                peer.set_overlay(raw)
                with self.assertRaises(ValueError):
                    peer.compose()
                self.assertFalse(peer.writes)
        peer = FakeRegistry()
        peer.scratch_config["rootfs"]["diff_ids"] = [digest(b"wrong decompressed layout")]
        with self.assertRaisesRegex(ValueError, "uncompressed digest differs"):
            peer.compose()
        self.assertFalse(peer.writes)


class RegistryTransportCheck(unittest.TestCase):
    def test_config_upload_never_uses_a_foreign_location(self):
        registry = object.__new__(Registry)
        raw = b'{"fixture":true}'
        entry = descriptor(CONFIG[OCI_MANIFEST], raw)
        with patch.object(registry, 'head_blob', return_value=False), patch.object(registry, 'metadata') as requests:
            requests.return_value = (202, {'location':'https://foreign.example/v2/' + REPO + '/blobs/uploads/ref'}, b'')
            with self.assertRaisesRegex(ValueError, 'unexpected destination'):
                registry.upload_config(REPO, entry, raw)
            self.assertEqual(requests.call_count, 1)

    def test_registry_exact_content_and_idempotent_blob_contract(self):
        registry = object.__new__(Registry)
        raw = b'{"fixture":"config"}'
        entry = descriptor(CONFIG[OCI_MANIFEST], raw)
        with patch.object(registry, 'metadata') as request:
            request.return_value = (200, {'docker-content-digest':entry['digest'], 'content-length':str(len(raw))}, b'')
            registry.upload_config(REPO, entry, raw)
            self.assertEqual(request.call_count, 1)
        with patch.object(registry, 'metadata') as request:
            request.side_effect = [
                (404, {}, b''), (202, {'location':'/v2/' + REPO + '/blobs/uploads/fixture?_state=opaque'}, b''),
                (201, {'docker-content-digest':entry['digest']}, b''),
                (200, {'docker-content-digest':entry['digest'], 'content-length':str(len(raw))}, b''),
            ]
            registry.upload_config(REPO, entry, raw)
            self.assertEqual([call.args[0] for call in request.call_args_list], ['HEAD','POST','PUT','HEAD'])
            self.assertTrue(request.call_args_list[2].args[1].endswith('digest='+entry['digest']))
            self.assertEqual(request.call_args_list[2].kwargs['body'], raw)


if __name__ == "__main__":
    unittest.main()
