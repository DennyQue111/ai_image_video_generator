"""Backend integration and ownership checks for the native export route."""
import importlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


class NativeExportRouteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory(prefix="native-route-")
        cls.root = Path(cls.temporary.name)
        cls.old_data = os.environ.get("APP_DATA_DIR")
        os.environ["APP_DATA_DIR"] = str(cls.root)
        sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
        cls.route = importlib.import_module("routes.editing_studio")
        cls.asset = cls.root / "users" / "owner" / "editPanel" / "uploads" / "video" / "test.mp4"
        cls.asset.parent.mkdir(parents=True)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=red:s=160x90:r=24:d=1", "-c:v", "libx264", str(cls.asset)], check=True)

    @classmethod
    def tearDownClass(cls):
        if cls.old_data is None:
            os.environ.pop("APP_DATA_DIR", None)
        else:
            os.environ["APP_DATA_DIR"] = cls.old_data
        cls.temporary.cleanup()

    def request(self, owner):
        return {"_export_root": str(self.root / "exports"), "_owner_id": owner, "_owner_role": "user",
                "mode": "video", "format": "mp4", "resolution": "source", "quality": "high", "frame_rate": 24,
                "tracks": [{"id": "video-1", "type": "video"}],
                "clips": [{"type": "video", "trackId": "video-1", "assetId": "users/owner/editPanel/uploads/video/test.mp4",
                           "start": 0, "end": 1, "timelineStart": 0, "timelineDuration": 1}]}

    @patch.dict(os.environ, {"EDITING_EXPORT_ENGINE": "auto"})
    def test_backend_uses_native_engine_and_finishes(self):
        self.assertTrue(self.route._use_native_export(), "Build the native engine before running this test")
        self.route._EDITING_EXPORTS["route-test"] = {"status": "queued"}
        self.route._run_editing_export("route-test", self.request("owner"))
        state = self.route._EDITING_EXPORTS.pop("route-test")
        self.assertEqual(state["status"], "completed", state.get("error"))
        self.assertTrue(Path(state["path"]).is_file())

    @patch.dict(os.environ, {"EDITING_EXPORT_ENGINE": "native"})
    def test_native_engine_rejects_another_users_asset(self):
        self.route._EDITING_EXPORTS["unauthorized-test"] = {"status": "queued"}
        self.route._run_editing_export("unauthorized-test", self.request("another-user"))
        state = self.route._EDITING_EXPORTS.pop("unauthorized-test")
        self.assertEqual(state["status"], "error")

    @patch.dict(os.environ, {"EDITING_EXPORT_ENGINE": "auto"})
    def test_mirrored_media_uses_legacy_fallback(self):
        mirrored = self.asset.with_name("mirrored.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-display_rotation", "0", "-display_hflip", "-i", str(self.asset),
                        "-c", "copy", str(mirrored)], check=True)
        request = self.request("owner")
        request["clips"][0]["assetId"] = "users/owner/editPanel/uploads/video/mirrored.mp4"
        self.route._EDITING_EXPORTS["fallback-test"] = {"status": "queued"}
        with self.assertLogs(self.route.logger, level="INFO") as logs:
            self.route._run_editing_export("fallback-test", request)
        state = self.route._EDITING_EXPORTS.pop("fallback-test")
        self.assertEqual(state["status"], "completed", state.get("error"))
        self.assertTrue(any("fallback" in line for line in logs.output))

    @patch.dict(os.environ, {"EDITING_EXPORT_ENGINE": "auto"})
    def test_anamorphic_media_uses_legacy_fallback(self):
        anamorphic = self.asset.with_name("anamorphic.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(self.asset), "-vf", "setsar=2/1", "-c:v", "libx264", str(anamorphic)], check=True)
        request = self.request("owner")
        request["clips"][0]["assetId"] = "users/owner/editPanel/uploads/video/anamorphic.mp4"
        self.route._EDITING_EXPORTS["aspect-test"] = {"status": "queued"}
        with self.assertLogs(self.route.logger, level="INFO") as logs:
            self.route._run_editing_export("aspect-test", request)
        state = self.route._EDITING_EXPORTS.pop("aspect-test")
        self.assertEqual(state["status"], "completed", state.get("error"))
        self.assertTrue(any("fallback" in line for line in logs.output))

    @patch.dict(os.environ, {"EDITING_EXPORT_ENGINE": "native"})
    def test_muted_clip_still_extends_timeline_range(self):
        request = self.request("owner")
        request["tracks"].append({"id": "muted", "type": "audio", "muted": True})
        request["clips"].append({"type": "audio", "trackId": "muted", "assetId": "unused",
                                 "start": 0, "end": 1, "timelineStart": 2, "timelineDuration": 1})
        import json
        for engine in ("native", "ffmpeg"):
            with self.subTest(engine=engine), patch.dict(os.environ, {"EDITING_EXPORT_ENGINE": engine}):
                self.route._EDITING_EXPORTS["range-test"] = {"status": "queued"}
                self.route._run_editing_export("range-test", request)
                state = self.route._EDITING_EXPORTS.pop("range-test")
                self.assertEqual(state["status"], "completed", state.get("error"))
                result = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", state["path"]]))
                self.assertAlmostEqual(float(result["format"]["duration"]), 3, places=2)

    @patch.dict(os.environ, {"EDITING_EXPORT_ENGINE": "ffmpeg"})
    def test_explicit_legacy_rollback(self):
        self.assertFalse(self.route._use_native_export())


if __name__ == "__main__":
    unittest.main()
