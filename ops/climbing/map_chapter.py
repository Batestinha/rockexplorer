"""Private map authority. Only the pinned operator calls this module.

Use the existing per-receipt Ed25519 convention. A public key supplied by a
client is never a trust root. The completed private inspection pins the key.
"""
import hashlib
import json
from pathlib import Path
import re
from uuid import UUID

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def registration(policy, authorized, original, guide, selection):
    require(authorized == [original] and re.fullmatch('[a-f0-9]{64}', original)
            and original not in policy['web'] and original not in policy.get('held', []),
            'Use one authorized, unheld chapter PDF')
    docs = [d for d in policy['documents'] if d['id'] == original]
    require(len(docs) == 1 and docs[0].get('authorized') is True, 'Missing or ambiguous authorized chapter')
    edition = docs[0].get('edition') or {}
    file, witness = selection['file'], selection['witnessId']
    require(isinstance(guide, str) and guide.strip() and guide == edition.get('title')
            and isinstance(file, str) and file.strip() and file == edition.get('file')
            and str(UUID(witness)) == witness, 'Use the canonical title, exact chapter file and witness UUID')
    number, total = edition.get('number'), edition.get('total')
    require(type(number) is type(total) is int and 1 <= number <= total and total > 1,
            'Expected a numbered registered chapter')
    return dict(file=file, number=number, total=total, editionId=edition.get('id'), witnessId=witness)


def message(delivery, inspection, binding):
    return json.dumps(['rockingest.map-chapter.v1', delivery, inspection, binding],
                      ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def attest(result, packet, registered):
    # No generic payload, file path, key or operation is accepted.
    ref, = packet['inspect']
    target, = result['targets']
    require(result.get('readOnly') is True and Path('operation').read_text() == 'preview'
            and set(packet) == {'original', 'inspect'}, 'Chapter inspection only')
    if 'reason' in target:
        return
    binding = target.pop('binding')
    inspection, delivery = ref['inspectionId'], Path.cwd().name
    require(str(UUID(inspection)) == inspection and re.fullmatch('[a-f0-9]{64}', delivery)
            and all(binding[k] == v for k, v in dict(registered, id=ref['id'], revision=ref['revision'],
                    guide=ref['guide'], sourceId=ref['mapSourceId'], original=packet['original']).items()),
            'Wrong chapter projection')
    key = Ed25519PrivateKey.generate()
    verifier = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    target['chapter'] = dict(binding=binding, inspectionId=inspection, delivery=delivery, verifier=verifier.hex(),
                             signature=key.sign(message(delivery, inspection, binding)).hex())


def verify(receipt, policy, authorized, original, guide, source, target, revision):
    delivery, binding = receipt['delivery'], receipt['binding']
    require(re.fullmatch('[a-f0-9]{64}', delivery), 'Invalid chapter delivery')
    archived = Path.cwd().parent / delivery / 'preview.json'
    require(archived.resolve() == archived and archived.is_file() and archived.stat().st_size <= 262144,
            'Missing private chapter inspection. Inspect again')
    folder = archived.parent
    require(not (folder / 'hold').exists(), 'Private chapter inspection is held')
    request = folder / 'input.json'
    require(request.is_file() and request.stat().st_size <= 262144
            and (folder / 'operation').read_text() == 'preview', 'Missing private chapter request')
    raw = request.read_bytes()
    require(hashlib.sha256(b'preview' + raw).hexdigest() == delivery,
            'Private chapter request changed. Inspect again')
    preview = json.loads(archived.read_bytes())
    projection = preview['projection']
    row, = projection['targets']
    require(preview['delivery'] == delivery and projection.get('readOnly') is True
            and row.get('chapter') == receipt, 'Chapter receipt differs from the private inspection')
    current = registration(policy, authorized, original, guide, binding)
    require(all(binding[k] == v for k, v in dict(current, original=original, guide=guide, sourceId=source,
                id=target, revision=revision).items()), 'Changed target, chapter or registration. Inspect again')
    ref = dict(id=target, revision=revision, mapSourceId=source, guide=guide, inspectionId=receipt['inspectionId'],
               chapter=dict(file=current['file'], witnessId=current['witnessId']))
    require(json.loads(raw)['packets'] == [dict(original=original, inspect=[ref])],
            'Chapter receipt differs from the original inspection request')
    verifier = Ed25519PublicKey.from_public_bytes(bytes.fromhex(receipt['verifier']))
    verifier.verify(bytes.fromhex(receipt['signature']), message(delivery, receipt['inspectionId'], binding))
