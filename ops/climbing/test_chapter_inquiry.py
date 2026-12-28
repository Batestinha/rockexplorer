import unittest
from chapter_inquiry import patch


class FieldChecks(unittest.TestCase):
    def setUp(self):
        self.state=dict(createdByHuman=False, record=dict(revision=7,stage='DEVELOPMENT_ADVANCED',
            visibility='PUBLIC',name='Edited',parentId='s',media=[],climb={'ownership':'SECTOR'}))

    def test_keep_human_name_allow_unrelated_media(self):
        fields=dict(name='Title',media=['source'])
        delta,deny=patch(self.state,7,fields,['name'],False)
        self.assertEqual(delta,{'media':['source']})
        self.assertEqual(deny,{'name':'protected'})
        self.state['record'].update(delta)
        self.assertEqual(patch(self.state,7,fields,['name'],False)[0],{})
        self.assertEqual(self.state['record']['name'],'Edited')

    def test_no_partial_reparent_or_logged_identity_changes(self):
        fields=dict(parentId='r',climb={'ownership':'ROCK','rockId':'r'})
        for human,logged in [([],True),(['parentId'],False),(['climb'],False)]:
            delta,deny=patch(self.state,7,fields,human,logged)
            self.assertFalse(delta)
            self.assertEqual(set(deny),set(fields))
        self.assertEqual(patch(self.state,7,fields,[],False),(fields,{}))
        with self.assertRaises(ValueError):
            patch(self.state,7,dict(fields,parentId='x'),[],False)

    def test_pending_or_stale_blocks_all(self):
        self.assertFalse(patch(self.state,6,{'name':'stale'},[],False)[0])
        self.state['pendingCorrections']=['name']
        self.assertFalse(patch(self.state,7,{'media':['img']},[],False)[0])

    def test_never_replace_point_drawing_or_voted_grade(self):
        self.state['record'].update(spatial=dict(point=[1,2]),climb=dict(drawings=['x']),
                                    ratings=dict(grade=dict(voters=1)))
        fields=dict(media=['photo'],grade='6B',spatial=dict(point=[2,2]))
        self.assertFalse(patch(self.state,7,fields,[],False)[0])

    def test_require_the_original_marked_crop(self):
        import hashlib
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from chapter_inquiry import check_assets
        sha=hashlib.sha256(b'photo').hexdigest()
        panel=dict(sources=['src'],page='1',asset=dict(sha256=sha,native='a'*64,rect=[1,2,3,4]))
        decisions=dict(scans={'1':dict(sha256='a'*64)},sectors=[dict(rocks=[dict(ref='a',panels={'p':panel})])])
        result=dict(actions=[dict(ref='a',lines=[dict(panel='p',source='src')])])
        with TemporaryDirectory() as work:
            photo=Path(work)/(sha+'.png')
            photo.write_bytes(b'photo')
            self.assertEqual(check_assets(result,decisions,Path(work)),{'scans':1,'panels':1})
            photo.write_bytes(b'changed')
            with self.assertRaises(ValueError):
                check_assets(result,decisions,Path(work))
