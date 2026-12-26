import hashlib
import json
from pathlib import Path
import runpy
import tempfile
import unittest

prepare = runpy.run_path(str(Path(__file__).resolve().parents[2] / 'ops/images/serve-walking.py'))['prepare']


class WalkingGraph(unittest.TestCase):
    def test_graph_isolation_and_tamper(self):
        def put(path, obj):
            raw = json.dumps(obj).encode()
            path.write_bytes(raw)
            return hashlib.sha256(raw).hexdigest()

        with tempfile.TemporaryDirectory() as work:
            root = Path(work).resolve()
            graph = root / 'pending/graph'
            name = '2/000/123/456.gph'
            tile = graph / 'tiles' / name
            tile.parent.mkdir(parents=True)
            data = put(tile, 'test tile')
            config = put(graph / 'config.json', dict(mjolnir={}, httpd=dict(service=dict(
                interrupt='ipc:///tmp/interrupt', listen='tcp://*:8002'))))
            tiles = put(graph / 'tiles.json', {name:data})
            binding = put(graph / 'binding.json', dict(sourceSha256=data, configSha256=config, tilesSha256=tiles))
            pin = put(graph.parent / 'region.json', dict(graphSha256=binding, sourceSha256=data))
            graph.parent.rename(root / pin)
            result = json.loads(prepare(root, pin))
            self.assertEqual(result['httpd']['service']['listen'], 'tcp://*:8003')
            self.assertEqual(result['httpd']['service']['interrupt'], 'ipc:///tmp/walk-interrupt')
            folder = root / pin / 'graph/tiles'
            self.assertEqual(result['mjolnir']['tile_dir'], str(folder))
            extra = folder / 'unexpected.gph'
            extra.touch()
            with self.assertRaisesRegex(ValueError, 'unlisted'):
                prepare(root, pin)
            extra.unlink()
            (folder / name).write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'tile mismatch'):
                prepare(root, pin)
            with self.assertRaisesRegex(ValueError, 'invalid walking'):
                prepare(root, '../')


if __name__ == '__main__':
    unittest.main()
