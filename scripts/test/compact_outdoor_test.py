"""Small synthetic MVT and PMTiles fixtures, run from outdoor-deployment.test.ts."""
import gzip
import io
import struct
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib'))
import compact_outdoor as c  # noqa: E402


def layer(name, features):
    keys = ['label_class', 'label_id', '@relation_id', '@id', 'label_text', 'anchor_lng']
    values = ['route', 'route-1', '123', 'way1', 'way2', 'One', 'Two', '8', '9']
    result = c.packed(1, name.encode()) + b'\x78\x02'
    for way, text, line in features:
        tags = bytes([0, 0, 1, 1, 2, 2, 3, way, 4, text, 5, way + 4])
        result += c.packed(2, c.packed(2, tags) + b'\x18\x02' + c.packed(4, bytes(line)))
    result += b''.join(c.packed(3, k.encode()) for k in keys)
    result += b''.join(c.packed(4, c.packed(1, v.encode())) for v in values)
    return result


def archive(tile):
    data = gzip.compress(tile)
    entries = [(3, 1, len(data), 0), (c.FIRST_TILE, 2, len(data), 0),
               (c.FIRST_TILE + 3, 1, len(data), 0)]
    index = c.encode_directory(entries)
    meta = gzip.compress(b'{"vector_layers":[]}')
    start = c.HEADER + len(index) + len(meta)
    header = bytearray(c.HEADER)
    header[:8] = b'PMTiles\x03'
    header[96:102] = bytes([1, 2, 2, 1, 0, 16])
    struct.pack_into('<11Q', header, 8, 127, len(index), 127+len(index), len(meta),
                     start, 0, start, len(data), 4, 3, 1)
    return bytes(header) + index + meta + data


a = [9, 20, 10, 10, 4, 5]  # (10,5) to (12,2)
b = [9, 6, 8, 10, 3, 0]    # (3,4) to (1,4)
link = [9, 24, 4, 10, 17, 4]  # (12,2) to (3,4)


class DisplayTest(unittest.TestCase):
    def test_paths_and_metadata(self):
        for order in [(a, link, b), (a, b, link), (b, link, a)]:
            src = layer('label_lines', [(i % 2 + 3, 5, path) for i, path in enumerate(order)]
                        + [(4, 6, a), (3, 5, b + b)])
            result = c.compact_lines(src)
            features = [dict((k, v) for k, v, _ in c.fields(f)) for field, f, _ in c.fields(result) if field == 2]
            self.assertEqual(len(features), 3)
            self.assertEqual(features[0][4], bytes([9, 20, 10, 26, 4, 5, 17, 4, 3, 0]))
            self.assertEqual(dict(c.attributes(features[0][2])), {0: 0, 1: 1, 2: 2, 4: 5, 5: 7})
            self.assertEqual(features[1][4], bytes(a))
            self.assertIn(3, dict(c.attributes(features[1][2])))
            self.assertEqual(features[2][4], bytes(b + b))
        # Neither gaps nor reversed ends imply a connection.
        src = layer('label_lines', [(4, 5, a), (3, 5, b), (3, 5, b)])
        self.assertEqual(c.compact_lines(src), src)

    def test_offsets_runs_and_unchanged_payload(self):
        raw = c.packed(3, layer('roads', [(4, 5, a)]))
        out = io.BytesIO()
        stats = c.repack(io.BytesIO(archive(raw)), out, rate=0)
        self.assertEqual(stats['addressedTiles'], 3)
        data = out.getvalue()
        self.assertEqual(data[100:102], bytes([10, 16]))
        _, entries, sizes = c.index(data[:127], data)
        self.assertEqual(entries, [(c.FIRST_TILE, 2, 0), (c.FIRST_TILE + 3, 1, 0)])
        self.assertEqual(len(sizes), 1)
        self.assertEqual(gzip.decompress(data[struct.unpack_from('<Q', data, 56)[0]:]), raw)

    def test_oversize_and_invalid_inputs_fail_closed(self):
        raw = c.packed(3, layer('roads', [(4, 5, a)] * 300))
        with patch.object(c, 'LIMIT', 1024), self.assertRaisesRegex(ValueError, 'still exceeds'):
            c.repack(io.BytesIO(archive(raw)), io.BytesIO(), rate=0)
        with self.assertRaises(ValueError):
            c.inflate(gzip.compress(b'x' * 1025), 1024)
        with self.assertRaises(ValueError):
            c.line(bytes(a[:-1]))
        with self.assertRaisesRegex(ValueError, 'digest differs'):
            c.repack(io.BytesIO(archive(raw)), io.BytesIO(), rate=0, expected='0'*64)

    def test_large_route_tile(self):
        raw = c.packed(3, layer('label_lines', [(3, 5, a), (4, 5, [9, 24, 4, 10, 3, 6])] * 120))
        out = io.BytesIO()
        with patch.object(c, 'LIMIT', 2048):
            stats = c.repack(io.BytesIO(archive(raw)), out, rate=0)
        self.assertLess(stats['maxDecodedBytes'], 2048)
        self.assertEqual(len(stats['changed']), 2)


if __name__ == '__main__':
    unittest.main()
