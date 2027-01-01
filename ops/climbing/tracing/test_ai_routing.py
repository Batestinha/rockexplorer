import unittest
from unittest.mock import patch, Mock
import ai_routing as a


class Routing(unittest.TestCase):
    def setUp(self):
        self.native = Mock(return_value={'local':True})
        self.rpc = self.enterContext(patch.object(a,'rpc'))
        self.enterContext(patch.object(a,'enabled',return_value=True))
    def run_route(self):
        return a.visual('verify',{'prompt':'task','images':[]},self.native,lambda:None)
    def test_shadow_invokes_once(self):
        self.rpc.return_value={'shadow':True}
        self.assertEqual(self.run_route(),{'local':True})
        self.native.assert_called_once_with()
    def test_failover(self):
        self.rpc.side_effect=[{'account':'a','native':True,'lease':'x'}, {}, {'answer':{'ok':True}}]
        self.native.side_effect=RuntimeError('model unavailable: quota')
        self.assertEqual(self.run_route(),{'ok':True})
        self.assertEqual(self.rpc.call_args_list[1].kwargs['status'],'limit')
        self.assertEqual(self.rpc.call_args.kwargs['exclude'],['a'])
    def test_no_bypass_when_unavailable(self):
        self.rpc.return_value={'wait':True}
        with self.assertRaises(a.Unavailable):
            self.run_route()
        self.native.assert_not_called()

    def test_only_switch_after_second_transient(self):
        requests = []
        replies = iter([dict(account='a', error='transient', handoff=False),
                        dict(account='a', error='transient', handoff=True),
                        dict(answer={'ok': True})])
        def request(op, **params):
            requests.append(list(params['exclude']))
            return next(replies)
        self.rpc.side_effect = request
        self.assertEqual(self.run_route(), {'ok': True})
        self.assertEqual(requests, [[], [], ['a']])

    def test_native_transient_retries_before_handoff(self):
        lease = dict(native=True, account='a', lease='1')
        self.rpc.side_effect = [lease, dict(handoff=False), {**lease, 'lease':'2'}, {}]
        self.native.side_effect = [RuntimeError('model unavailable: network'), {'ok': True}]
        self.assertEqual(self.run_route(), {'ok': True})
        self.assertEqual(self.rpc.call_args_list[2].kwargs['exclude'], [])
        self.native.assert_called_with(routed=True)
