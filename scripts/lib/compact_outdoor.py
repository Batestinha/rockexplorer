"""Pack the outdoor display pyramid. Only oversized MVTs need re-encoding.

The shared map uses the overview below zoom 10. For a route split across OSM
ways, join touching directed segments with matching display attributes.
Keep every edge in its original direction, including repeated
paths. Raw extraction, navigation, and the attribute-bearing way layers
remain independent of this display-only representation.
"""
import argparse
import gzip
import hashlib
import itertools
import json
import os
import struct
import time
import zlib
from collections import defaultdict, deque
from pathlib import Path

MIB = 1 << 20
LIMIT = 8 * MIB
MIN_ZOOM = 10
MAX_ZOOM = 16
FIRST_TILE = (4**MIN_ZOOM - 1) // 3
HEADER = 127
MAX_ENTRIES = 2_000_000


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def number(n):
    require(n >= 0, "negative unsigned integer")
    result = bytearray()
    while n >= 128:
        result.append((n & 127) | 128)
        n >>= 7
    result.append(n)
    return bytes(result)


def read_number(data, pos):
    n = 0
    for shift in range(0, 70, 7):
        require(pos < len(data), "truncated varint")
        b = data[pos]
        pos += 1
        n |= (b & 127) << shift
        if b < 128:
            return n, pos
    raise ValueError("invalid varint")


def packed(key, data):
    return number(key * 8 + 2) + number(len(data)) + data


def fields(data):
    pos = 0
    while pos < len(data):
        start = pos
        tag, pos = read_number(data, pos)
        key, wire = divmod(tag, 8)
        require(key and wire in (0, 1, 2, 5), "invalid protobuf field")
        if wire == 0:
            value, pos = read_number(data, pos)
        else:
            if wire == 2:
                length, pos = read_number(data, pos)
            else:
                length = 8 if wire == 1 else 4
            require(pos + length <= len(data), "truncated protobuf field")
            value = data[pos:pos + length]
            pos += length
        yield key, value, data[start:pos]


def attributes(tags):
    pos = 0
    while pos < len(tags):
        key, pos = read_number(tags, pos)
        value, pos = read_number(tags, pos)
        yield key, value


def line(path):
    """Read one MVT path, retaining its exact delta bytes."""
    require(path and path[0] == 9, "invalid line command")
    x, pos = read_number(path, 1)
    y, pos = read_number(path, pos)
    start = x, y = ((x >> 1) ^ -(x & 1), (y >> 1) ^ -(y & 1))
    command, pos = read_number(path, pos)
    require(command & 7 == 2 and command > 2, "invalid LineTo")
    n, offset = command >> 3, pos
    for _ in range(n):
        dx, pos = read_number(path, pos)
        dy, pos = read_number(path, pos)
        x += (dx >> 1) ^ -(dx & 1)
        y += (dy >> 1) ^ -(dy & 1)
    if pos != len(path):  # Leave existing multipart features intact.
        return None
    return start, (x, y), n, path[offset:]


def joined(paths):
    """Join touching ways in the same direction, never across a gap.

    Line-following text needs the entire continuous run. Track both ends so a
    way can prepend, append, or bridge two chains in source order. Keep the
    first feature's position for collision priority.
    """
    starts, ends, chains = {}, {}, {}
    for index, (first, last, n, data) in paths:
        left, right = ends.pop(first, None), starts.get(last)
        if left is not None:
            start, _, count, pieces = chains[left]
            chains[left] = start, last, count + n, pieces
            pieces.append(data)
            ends[last] = left
        if right is not None and right != left:
            starts.pop(last)
            _, end, count, pieces = chains[right]
            if left is None:
                pieces.appendleft(data)
                starts[first] = right
                chains[right] = first, end, count + n, pieces
            else:
                del chains[right]
                ends.pop(last)
                ends[end] = left
                start, _, size, previous = chains[left]
                previous.extend(pieces)
                chains[left] = start, end, size + count, previous
        elif left is None:
            starts[first] = ends[last] = index
            chains[index] = first, last, n, deque([data])
    for index, ((x, y), _, size, pieces) in chains.items():
        if len(pieces) > 1:
            move = b'\x09' + b''.join(number(v * 2 if v >= 0 else -2 * v - 1) for v in (x, y))
            yield index, move + number(size * 8 + 2) + b''.join(pieces)
        else:
            yield index, None


def compact_lines(layer):
    keys, values = [], []
    for key, value, _ in fields(layer):
        if key == 3:
            keys.append(value)
        elif key == 4:
            values.append(value)
    if b'label_class' not in keys or b'label_id' not in keys:
        return layer
    groups = defaultdict(list)
    records = []
    for key, value, raw in fields(layer):
        index = len(records)
        records.append(raw)
        if key != 2:
            continue
        parts = list(fields(value))
        feature = {k: v for k, v, _ in parts}
        # Never combine features with a protobuf feature ID or extensions.
        if len(parts) != 3 or set(feature) != {2, 3, 4} or feature[3] != 2:
            continue
        props = [(keys[k], v, number(k) + number(v)) for k, v in attributes(feature[2])]
        attrs = {name: values[v] for name, v, _ in props}
        if (attrs.get(b'label_class') != packed(1, b'route') or not attrs.get(b'label_id')
                or not attrs.get(b'@relation_id') or len(attrs) != len(props)):
            continue
        # The source relation and all paint, text and filter tags must agree.
        # A way ID would incorrectly identify a whole joined route.
        common = tuple(sorted((name, v) for name, v, _ in props
                              if name not in (b'@id', b'anchor_lng', b'anchor_lat')))
        tags = b''.join(pair for name, _, pair in props if name != b'@id')
        path = line(feature[4])
        if path:
            groups[common].append((index, path, tags, raw))

    for members in groups.values():
        if len(members) == 1:
            continue
        by_index = {}
        for index, _, tags, raw in members:
            by_index[index] = (tags, raw)
            records[index] = b''
        for index, geometry in joined((i, path) for i, path, _, _ in members):
            tags, raw = by_index[index]
            records[index] = raw if geometry is None else packed(2, packed(2, tags) + b'\x18\x02' + packed(4, geometry))
    return b''.join(records)


def compact_tile(data):
    out = bytearray()
    for key, value, raw in fields(data):
        if key == 3 and next((v for k, v, _ in fields(value) if k == 1), None) == b'label_lines':
            out.extend(packed(3, compact_lines(value)))
        else:
            out.extend(raw)
    require(len(out) <= LIMIT, f"outdoor tile still exceeds {LIMIT} bytes ({len(out)})")
    return bytes(out)


def inflate(data, maximum):
    reader = zlib.decompressobj(31)
    result = reader.decompress(data, maximum + 1)
    require(len(result) <= maximum and reader.eof and not reader.unused_data, "invalid or oversized gzip stream")
    return result


def encode_directory(entries):
    data = bytearray(number(len(entries)))
    last = 0
    for tile, _, _, _ in entries:
        data.extend(number(tile - last))
        last = tile
    for index in (1, 2):
        for entry in entries:
            data.extend(number(entry[index]))
    end = None
    for _, _, length, offset in entries:
        data.extend(number(0 if offset == end else offset + 1))
        end = offset + length
    return gzip.compress(data, compresslevel=6, mtime=0)


def directory(payload):
    data = inflate(payload, 16 * MIB)
    count, pos = read_number(data, 0)
    require(0 < count <= MAX_ENTRIES, "invalid directory count")

    def column():
        nonlocal pos
        for _ in range(count):
            n, pos = read_number(data, pos)
            yield n

    ids = list(itertools.accumulate(column()))
    runs, sizes = list(column()), list(column())
    end = None
    for tile, run, size, offset in zip(ids, runs, sizes, column()):
        start = offset - 1 if offset else end
        require(start is not None and 0 < size <= LIMIT, "invalid archive range")
        yield tile, run, size, start
        end = start + size
    require(pos == len(data), "unexpected directory bytes")


def index(header, prefix):
    root, root_len, meta, meta_len, leaf, leaf_len, data, size, addressed, entries, contents = struct.unpack_from('<11Q', header, 8)
    require(root + root_len <= 16384 and meta + meta_len <= data and leaf + leaf_len <= data,
            "unsupported PMTiles layout")
    require(0 < contents <= entries <= MAX_ENTRIES, "unexpected PMTiles counts")
    metadata = json.loads(inflate(prefix[meta:meta + meta_len], 8 * MIB))
    for layer in metadata['vector_layers']:
        layer['minzoom'] = max(MIN_ZOOM, layer.get('minzoom', 0))
    if 'minzoom' in metadata:
        metadata['minzoom'] = MIN_ZOOM
    kept, offsets = [], {}
    count = total = end = 0

    def add(entry):
        nonlocal count, total, end
        tile, run, length, offset = entry
        require(run and tile >= end and offset + length <= size, "invalid PMTiles entry")
        end = tile + run
        count += 1
        total += run
        require(count <= entries and end <= (4**(MAX_ZOOM + 1)-1)//3, "invalid tile range")
        if end > FIRST_TILE:
            start = max(tile, FIRST_TILE)
            kept.append((start, end - start, offset))
            require(offsets.setdefault(offset, length) == length, "conflicting tile sizes")

    for entry in directory(prefix[root:root + root_len]):
        tile, run, length, offset = entry
        if run:
            add(entry)
        else:
            require(offset + length <= leaf_len, "invalid leaf directory")
            for i, child in enumerate(directory(prefix[leaf + offset:leaf + offset + length])):
                require(i or child[0] == tile, "incorrect first tile in leaf")
                add(child)
    require(entries == count and total == addressed and kept, "incomplete PMTiles directory")
    return metadata, kept, offsets


def write_index(out, header, metadata, kept, new_offsets, data_start, data_size):
    # PMTiles v3 permits a gap before the tile data. Reserve the index up
    # front so a multi-gigabyte build only writes the tile payload once.
    leaves, root = bytearray(), []
    for pos in range(0, len(kept), 4096):
        group = [(tile, run, *new_offsets[offset]) for tile, run, offset in kept[pos:pos + 4096]]
        block = encode_directory(group)
        root.append((group[0][0], 0, len(block), len(leaves)))
        leaves.extend(block)
    root_data = encode_directory(root)
    meta = gzip.compress(json.dumps(metadata, separators=(',', ':')).encode(), mtime=0)
    require(HEADER + len(root_data) <= 16384 and HEADER + len(root_data) + len(meta) + len(leaves) <= data_start,
            "PMTiles index exceeds reserved space")
    updated = bytearray(header)
    struct.pack_into('<11Q', updated, 8, HEADER, len(root_data), HEADER + len(root_data), len(meta),
                     HEADER + len(root_data) + len(meta), len(leaves), data_start, data_size,
                     sum(run for _, run, _ in kept), len(kept), len(new_offsets))
    updated[100] = MIN_ZOOM
    updated[118] = max(updated[118], MIN_ZOOM)
    out.seek(0)
    out.write(updated + root_data + meta + leaves)


def repack(source, out, rate=8, expected=None):
    """Stream distinct tiles in physical order, preserving PMTiles runs and shared offsets."""
    digest = hashlib.sha256()
    start = time.monotonic()
    consumed = 0

    def read(length):
        nonlocal consumed, start
        chunk = source.read(length)
        require(len(chunk) == length, "truncated archive")
        digest.update(chunk)
        consumed += length
        if rate and consumed >= MIB:
            time.sleep(max(0, consumed / (rate * MIB) - (time.monotonic() - start)))
            consumed, start = 0, time.monotonic()
        return chunk

    header = read(HEADER)
    require(header[:8] == b'PMTiles\x03' and header[96:100] == bytes([1, 2, 2, 1])
            and header[100] <= MIN_ZOOM and header[101] == MAX_ZOOM, "expected clustered gzip outdoor PMTiles v3")
    data, size = struct.unpack_from('<QQ', header, 56)
    require(HEADER < data <= 32 * MIB and data + size <= 4 * 1024 * MIB, "unbounded archive")
    metadata, kept, offsets = index(header, header + read(data - HEADER))
    data_start = max(data + MIB, 2 * MIB)
    out.seek(data_start)
    new_offsets = {}
    changed = {}
    maximum = pos = 0
    for offset in sorted(offsets):
        require(pos <= offset, "overlapping ranges")
        while pos < offset:
            pos += len(read(min(MIB, offset - pos)))
        encoded = read(offsets[offset])
        pos += len(encoded)
        decoded = inflate(encoded, 32 * MIB)
        if len(decoded) > LIMIT:
            old = len(decoded)
            decoded = compact_tile(decoded)
            encoded = gzip.compress(decoded, compresslevel=6, mtime=0)
            require(len(encoded) <= LIMIT, "oversized compressed tile")
            changed[offset] = [old, len(decoded)]
        maximum = max(maximum, len(decoded))
        new_offsets[offset] = (len(encoded), out.tell() - data_start)
        out.write(encoded)
    while pos < size:
        pos += len(read(min(MIB, size - pos)))
    require(not source.read(1), "unexpected trailing data")
    require(not expected or expected == digest.hexdigest(), "input archive digest differs")
    final_size = out.tell()
    require(final_size <= 4 * 1024 * MIB, "oversized archive")
    write_index(out, header, metadata, kept, new_offsets, data_start, final_size - data_start)
    return dict(inputSha256=digest.hexdigest(), byteSize=final_size, maxDecodedBytes=maximum,
                addressedTiles=sum(run for _, run, _ in kept), distinctTiles=len(new_offsets),
                changed=[(tile, run, *changed[offset]) for tile, run, offset in kept if offset in changed])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--expected-sha256')
    args = parser.parse_args()
    with args.source.open('rb', buffering=MIB) as src, args.destination.open('xb', buffering=MIB) as dst:
        try:
            report = repack(src, dst, expected=args.expected_sha256)
            dst.flush()
            os.fsync(dst.fileno())
        except BaseException:
            args.destination.unlink()
            raise
    print(json.dumps(report))
