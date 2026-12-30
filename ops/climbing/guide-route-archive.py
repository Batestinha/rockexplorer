"""Private signer helper. Select only inside the pinned, authorized archive."""
import hashlib
import json
from pathlib import Path


def grade_capture(root, original, edits=()):
    policy = json.loads((root/'library.json').read_bytes())
    registered = policy['web'].get(original)

    def require(ok, message):
        if not ok:
            raise ValueError(message)

    require((root/'authorized').read_text().splitlines() == [original]
            and original not in policy['held'], 'Use one authorized grade source')
    if not registered:
        require(not any(e['value']['legacy'].get('capture') for e in edits),
                'Missing authorized web page')
        return None

    def verified(path, digest):
        require(path.resolve() == path and path.is_file() and 0 < path.stat().st_size <= 8388608,
                'Invalid archive file')
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == digest, 'Archived source changed')
        return json.loads(data)

    path = Path(json.loads((root/'source-paths.json').read_bytes())[original])
    page = verified(path, original)
    index = verified(path.parent/'asset-index.json', (root/'gallery-index.sha256').read_text().strip())
    matches = [x for x in index if x['document'] == original]
    require(len(matches) == 1 and registered['url'] == page['url'] == matches[0]['url']
            and path.name == registered['file'] == 'page-'+str(matches[0]['index'])+'.json',
            'Conflicting archive page identity')
    for edit in edits:
        value = edit['value']
        require(value['legacy'].get('capture') == page['url'], 'Wrong reviewed archive page')
        witnesses = value.get('witnesses')
        require(isinstance(witnesses, list) and 1 <= len(witnesses) <= 65, 'Missing archive evidence')
        for witness in witnesses:
            steps = witness['path']
            require(isinstance(steps, list) and 2 <= len(steps) <= 8 and
                    steps[0] in ('tables', 'prose', 'galleries', 'headings'), 'Invalid archive path')
            item = page
            for key in steps:
                require((isinstance(item, dict) and isinstance(key, str) and key in item) or
                        (isinstance(item, list) and type(key) is int and 0 <= key < len(item)),
                        'Archive path does not resolve')
                item = item[key]
            require(isinstance(item, str) and item.strip() and
                    hashlib.sha256(item.encode()).hexdigest() == witness['sha256'],
                    'Archive text digest mismatch')
    return page['url']
