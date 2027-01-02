"""Private signer and inspection checks for an indexed web AREA paragraph."""
import hashlib
import re
from urllib.parse import urlsplit


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


def publisher(url):
    parsed = urlsplit(url)
    require(parsed.scheme == 'https' and parsed.hostname and not parsed.username
            and not parsed.password and not parsed.port and not parsed.query and not parsed.fragment,
            'Expected an HTTPS publisher or page')
    return parsed.hostname.removeprefix('www.'), parsed.path or '/'


def witness(document, page, proof, selection):
    """The caller supplies the verified archive page and the owner SQL result."""
    require(isinstance(selection, dict) and set(selection) == {'paragraph', 'prose'}
            and all(type(i) is int and i >= 0 for i in selection.values()),
            'Supply zero-based paragraph and prose indices')
    paragraph, prose = selection['paragraph'], selection['prose']
    delivery = proof['origin']
    require(sha(proof['prose']) == delivery['descriptionSha256'], 'Published AREA digest changed')
    host, path = publisher(page['url'])
    subjects = delivery['subjects']
    require(subjects and all(s['kind'] == 'web' and s['sourceId'] == delivery['source']
            and s.get('subjectId') and publisher(s['url']) in ((host, '/'), (host, path))
            for s in subjects), 'Archive outside the delivered web source')
    parts = re.split(r'\r?\n[ \t\r\n]*\n', proof['prose'])
    require(paragraph < len(parts) and isinstance(page.get('prose'), list)
            and prose < len(page['prose']), 'Missing AREA paragraph or indexed archive prose')
    published, archived = parts[paragraph], page['prose'][prose]
    require(isinstance(archived, str) and archived.strip(), 'Expected nonempty indexed archive prose')
    # Never fold punctuation, spelling, other whitespace or neighbouring text.
    require(published == archived or
            published == 'Access: ' + re.sub(' +', ' ', archived),
            'Indexed prose does not account for the complete published AREA paragraph')
    return dict(selection, document=document, url=page['url'], archiveSha256=sha(archived),
                paragraphSha256=sha(published), delivery=delivery)


def verify(packet, page, state):
    edit, = packet['edits']
    action, = packet['plan']['actions']
    value = edit['value']
    binding = value['webPassage']
    selector = value['withholdPassages']
    record = state['record']
    require(packet['operation'] == 'AMEND' and packet['plan']['subject'] == 'placeAccess'
            and edit['field'] == 'independentAccess' and action['decision'] == 'correct'
            and set(value) == {'seal', 'sectorRevision', 'webPassage', 'withholdPassages'}
            and record['kind'] == 'AREA' and record['visibility'] == 'PUBLIC'
            and record['id'] == action['recordId'] == selector['areaId']
            and record['revision'] == action['revision'] == selector['revision'] == binding['delivery']['revision']
            and packet['sourceId'] == binding['delivery']['source']
            and packet['guide'] == page['url'] and record['sources'] == binding['delivery']['subjects']
            and selector['descriptionSha256'] == binding['delivery']['descriptionSha256']
            and selector['paragraphs'] == [binding['paragraph']],
            'Use only the inspected published AREA, source, revision and paragraph')
    expected = witness(packet['original'], page, dict(origin=binding['delivery'], prose=record['description']),
                       {k: binding[k] for k in ('paragraph', 'prose')})
    require(binding == expected, 'Web passage evidence changed. Inspect again')
