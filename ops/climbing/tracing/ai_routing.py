"""Private RockSuite worker protocol. No user-controlled destinations or identity."""
import http.client
import json
import os
from pathlib import Path
import socket


class Unavailable(RuntimeError):
    pass


class Connection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(320)
        self.sock.connect(os.environ['ROCKSUITE_AI_SOCKET'])


def enabled():
    return bool(os.environ.get('ROCKSUITE_AI_SOCKET'))


def rpc(op, **params):
    connection = Connection('localhost')
    try:
        token = Path(os.environ['ROCKSUITE_AI_TOKEN_FILE']).read_text().strip()
        body = json.dumps(dict(op=op, params=params), ensure_ascii=False, allow_nan=False).encode()
        connection.request('POST', '/v1', body, {'Authorization': 'Bearer '+token, 'Content-Type': 'application/json'})
        response = connection.getresponse()
        if response.status != 200:
            raise Unavailable('AI routing unavailable')
        result = json.loads(response.read(5*1024**2))
        if not isinstance(result, dict):
            raise Unavailable('Invalid routing response')
        return result
    except (OSError, KeyError, ValueError, http.client.HTTPException):
        raise Unavailable('AI routing unavailable') from None
    finally:
        connection.close()


def visual(task, data, native, check):
    if not enabled():
        return native()
    excluded = []
    for _ in range(4):
        check()
        result = rpc('attempt', task=task, prompt=data['prompt'], images=data['images'],
                     output=8192, exclude=excluded)
        if result.get('shadow'):
            return native()
        if result.get('wait'):
            break
        if result.get('native'):
            try:
                answer = native(routed=True)
            except Exception as exc:
                message = str(exc).lower()
                code = ('limit' if any(s in message for s in ('usage limit','usage_limit','rate limit','quota'))
                        else 'auth' if any(s in message for s in ('auth','login'))
                        else 'invalid' if isinstance(exc, ValueError) else 'transient')
                outcome = rpc('finish', lease=result['lease'], status=code)
                if not isinstance(exc, (ValueError, RuntimeError)):
                    raise
                if code == 'transient' and not outcome.get('handoff'):
                    continue
            else:
                rpc('finish', lease=result['lease'], status='ok')
                return answer
        elif 'answer' in result:
            return result['answer']
        elif result.get('error') == 'transient' and not result.get('handoff'):
            continue
        excluded.append(result['account'])
    raise Unavailable('No qualified visual route is available')
