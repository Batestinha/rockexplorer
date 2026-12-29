"""One stateless visual inference. No tools, database, delivery channel or writable host files."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys

from climbing_ingest_worker import codex_environment as ce


def infer(prompt, images):
    config = ce.codex_child_process_config()
    login = Path('/login/auth.json')
    with ce.disposable_codex_directory(prefix='trace-') as parent:
        parent.chmod(0o711)
        env = ce.stage_codex_home(config, parent/'runtime', canonical_auth_path=login)
        scratch = Path(env['TMPDIR'])
        output = scratch/'decision'
        files = []
        for i, raw in enumerate(images):
            path = parent/f'view-{i}.jpg'
            path.write_bytes(base64.b64decode(raw, validate=True))
            os.chown(path, config.uid, config.gid)
            files.append(path)
        args = ce.codex_review_exec_args(['codex'], cwd=Path('/trace'), output_path=output,
            codex_home=Path(env['CODEX_HOME']), model=os.getenv('TRACE_MODEL','gpt-6.2-sol'),
            reasoning_effort='high', images=tuple(files), canonical_auth_path=login)
        for flag in ('shell_tool','plugins','computer_use','multi_agent','image_generation'):
            args[1:1] = ['--disable',flag]
        args[1:1] = ['-c','project_doc_max_bytes=0','-c','web_search="disabled"']
        result = subprocess.run(args, input=prompt.encode(), stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, cwd=Path('/trace'), **{**ce.codex_popen_kwargs(config), 'env':env})
        ce.reclaim_codex_tree(scratch)
        if result.returncode or not output.is_file():
            error = (result.stdout + result.stderr).lower()
            for word in (b'usage limit',b'usage_limit',b'rate limit',b'quota',b'auth',b'login',b'network',b'config'):
                if word in error:
                    raise RuntimeError('model unavailable: '+word.decode())
            raise RuntimeError('model failed '+str(result.returncode))
        return json.loads(output.read_text().strip().removeprefix('```json').removeprefix('```').removesuffix('```'))


if __name__ == '__main__':
    data = json.load(sys.stdin)
    print(json.dumps(infer(data['prompt'],data['images']),allow_nan=False))
