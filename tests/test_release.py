import json
from pathlib import Path
import unittest
from unittest.mock import patch
from zipfile import ZipFile
import publish_store as store
import package_store

ITEM="bdcnnlcmaejogkddockbmngedjfjcmkh"
RESOURCE=f"publishers/07608d97-5752-422f-8ee6-3ab78efa7a4f/items/{ITEM}"


class Release(unittest.TestCase):
    def setUp(self):
        self.zip=package_store.build()

    def test_reproducible_package(self):
        original = self.zip.read_bytes()
        self.assertEqual(original, package_store.build().read_bytes())

    def test_only_runtime_files(self):
        with ZipFile(self.zip) as z:
            self.assertEqual(len(z.namelist()),len(package_store.FILES))
            self.assertFalse(any("tests/" in n or "tennis." in n for n in z.namelist()))
            panel = z.read("sidepanel.html").decode()
            self.assertNotIn("网球经典版", panel)
            self.assertNotIn("tennis.html", panel)
            self.assertNotIn('id="login"', panel)
            self.assertIn("打开预约页", panel)
            self.assertIn("读取场地与排期", panel)
        workflow=Path(".github/workflows/chrome-web-store.yml").read_text(encoding="utf8")
        self.assertIn(ITEM,workflow)
        self.assertNotIn("DEFAULT_PUBLISH",workflow)
        self.assertIn("workflow_dispatch:",workflow)

    @patch.object(store,"request")
    @patch("builtins.print")
    def test_delayed_review(self,quiet,request):
        request.side_effect=[{"name":RESOURCE},{"name":RESOURCE,"uploadState":"SUCCEEDED"},
                             {"name":RESOURCE,"state":"PENDING_REVIEW"}]
        store.submit(RESOURCE,"test",self.zip,"STAGED_PUBLISH")
        self.assertEqual(request.call_count,3)
        self.assertEqual(json.loads(request.call_args.kwargs["data"]),{"publishType":"STAGED_PUBLISH"})

    @patch.object(store,"request")
    def test_upload_only(self,request):
        request.side_effect=[{"name":RESOURCE},{"name":RESOURCE,"uploadState":"SUCCEEDED"}]
        with patch("builtins.print"):
            store.submit(RESOURCE,"test",self.zip,"STAGED_PUBLISH",upload_only=True)
        self.assertEqual(request.call_count,2)
        self.assertTrue(request.call_args.args[0].endswith(":upload"))

    @patch.object(store,"request")
    def test_block_pending_or_approved(self,request):
        for state in ("PENDING_REVIEW","STAGED"):
            request.return_value={"name":RESOURCE,"submittedItemRevisionStatus":{"state":state}}
            with self.assertRaises(RuntimeError):
                store.submit(RESOURCE,"test",self.zip,"STAGED_PUBLISH")
        self.assertEqual(request.call_count,2)

    @patch.object(store,"request")
    def test_block_replay_and_immediate_publish(self,request):
        request.return_value={"name":RESOURCE,"publishedItemRevisionStatus":{"distributionChannels":[{"crxVersion":"65535.0"}]}}
        with self.assertRaises(RuntimeError):
            store.submit(RESOURCE,"test",self.zip,"STAGED_PUBLISH")
        with self.assertRaises(ValueError):
            store.submit(RESOURCE,"test",self.zip,"DEFAULT_PUBLISH")
        self.assertEqual(request.call_count,1)
