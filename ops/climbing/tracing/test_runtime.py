"""Simulate systemd/Docker handoff without touching the host or interrupting reviews."""
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import workflow as w


class RuntimeReadiness(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root=Path(tmp.name)
        proof=root/'authority/proof'
        proof.mkdir(parents=True)
        (proof/'owner.image').write_text('owner-pin')
        (proof/'api.image').write_text('catalog-pin')
        (root/'heavy').touch()
        for p in (patch.object(w,'ROOT',root),patch.object(w,'RESIDENT',root),
                  patch.object(w,'RELEASES',root),patch.object(w,'HEAVY',root/'heavy'),
                  patch.object(w,'check'),patch.object(w.subprocess,'run',side_effect=self.command)):
            p.start()
            self.addCleanup(p.stop)
        self.good={'rockexplorer-climbing-api-1':'running owner-pin','rockdb-api-1':'running catalog-pin',
                   'rockexplorer-trace-owner':'running owner-pin','rockexplorer-trace-catalog':'running catalog-pin'}
        self.responses=[]
        self.restarts=[]

    def command(self,args,**kwargs):
        if args[:2]==['systemctl','restart']:
            self.restarts.append(args[2])
            return subprocess.CompletedProcess(args,0)
        self.assertEqual(args[:4],['docker','inspect','--type','container'])
        self.assertEqual(set(args[-4:]),set(self.good))
        reply=self.responses.pop(0)
        if isinstance(reply,Exception):
            raise reply
        if isinstance(reply,str):
            return subprocess.CompletedProcess(args,1,'/rockdb-api-1 running catalog-pin\n',reply)
        # Reverse the order to prove that image pins are checked by name.
        out=''.join(f'/{name} {state}\n' for name,state in reversed(reply.items()))
        return subprocess.CompletedProcess(args,0,out,'')

    def test_follow_release_through_docker_creation_in_one_dispatcher(self):
        for role in ('owner','catalog'):
            with self.subTest(role=role):
                target='rockexplorer-trace-'+role
                stale={**self.good,target:'running prior'}
                self.responses=[stale,stale,'Error response from daemon: No such container: '+target+'\n',
                                {**self.good,target:'created '+role+'-pin'},self.good]
                self.restarts=[]
                stop=threading.Event()
                with patch.object(w,'scan') as scan,patch.object(w,'resume_staged'),patch.object(w,'visual_capacity',return_value=2), \
                     patch.object(w,'select_job',return_value=None),patch.object(stop,'wait') as wait:
                    w.serve(None,stop)
                scan.assert_called_once_with(None)
                self.assertEqual(wait.call_count,2)
                wait.assert_called_with(3)
                self.assertEqual(self.restarts,['topomare-rockexplorer-digitize@'+role+'.service'])
                self.assertFalse(self.responses)

    def test_no_restart_for_partial_or_mismatched_deployment(self):
        helper='rockexplorer-trace-owner'
        for response in ['error: no such object: rockdb-api-1',
                         {k:v for k,v in self.good.items() if k!=helper},
                         {**self.good,helper:'running prior','rockdb-api-1':'running new-pin'},
                         subprocess.TimeoutExpired('inspect',15)]:
            self.responses=[response]
            with self.assertRaises(w.Pause):
                w.ensure_runtimes()
        self.assertEqual(self.restarts,[])

    def test_busy_or_already_updated_never_restarts(self):
        stale={**self.good,'rockexplorer-trace-owner':'running prior'}
        self.responses=[stale,stale,self.good]
        with self.assertRaisesRegex(w.Pause,'draining'):
            w.ensure_runtimes(busy=True)
        with self.assertRaisesRegex(w.Pause,'changed before restart'):
            w.ensure_runtimes()
        self.assertEqual(self.restarts,[])

    def test_unrelated_daemon_fault_is_not_a_readiness_wait(self):
        self.responses=['error: no such object: rockdb-api-1\npermission denied']
        with self.assertRaises(subprocess.CalledProcessError):
            w.ensure_runtimes()
        self.assertEqual(self.restarts,[])
