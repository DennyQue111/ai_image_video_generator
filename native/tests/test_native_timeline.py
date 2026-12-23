"""Integration test for the experimental native renderer; run after build.ps1."""
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from services.native_export_runner import render


class NativeTimelineTest(unittest.TestCase):
    def test_ui_formats_and_failure_cleanup(self):
        with tempfile.TemporaryDirectory(prefix="native-timeline-formats-") as directory:
            work = Path(directory)
            video, audio = work / "video.mp4", work / "audio.wav"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=red:s=160x90:r=24:d=1", "-c:v", "libx264", str(video)], check=True)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1", str(audio)], check=True)
            task = {"version": 1, "mode": "video", "frame_rate": 24, "timeline_start": 0, "timeline_end": 1,
                    "tracks": [{"id": "v", "type": "video"}, {"id": "a", "type": "audio"}],
                    "clips": [{"type": kind, "trackId": track, "source": str(path), "start": 0, "end": 1,
                               "timelineStart": 0, "timelineDuration": 1} for kind, track, path in (("video", "v", video), ("audio", "a", audio))]}
            manifest = work / "project.json"
            for mode, formats in (("video", ("mp4", "mov", "webm")), ("audio", ("mp3", "wav", "aac", "m4a"))):
                task["mode"] = mode
                manifest.write_text(json.dumps(task), encoding="utf-8")
                for extension in formats:
                    with self.subTest(format=extension):
                        output = work / f"result.{extension}"
                        render(manifest, output)
                        info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "json", str(output)]))
                        self.assertIn("audio", {stream["codec_type"] for stream in info["streams"]})
                        if mode == "video":
                            self.assertIn("video", {stream["codec_type"] for stream in info["streams"]})
            # A failed export must leave an existing destination untouched.
            task["mode"] = "video"
            task["clips"][0]["source"] = str(work / "missing.mp4")
            manifest.write_text(json.dumps(task), encoding="utf-8")
            destination = work / "existing.mp4"
            destination.write_bytes(b"existing data")
            with self.assertRaises(RuntimeError):
                render(manifest, destination)
            self.assertEqual(destination.read_bytes(), b"existing data")

    def test_fractional_frame_rate_stays_in_sync(self):
        with tempfile.TemporaryDirectory(prefix="native-timeline-fps-") as directory:
            work = Path(directory)
            video, audio = work / "video.mp4", work / "audio.wav"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=30000/1001:d=4", "-c:v", "libx264", str(video)], check=True)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=4", str(audio)], check=True)
            fps = 30000 / 1001
            duration = 90 / fps
            task = {"version": 1, "mode": "video", "frame_rate": fps, "timeline_start": 0, "timeline_end": duration,
                    "tracks": [{"id": "v", "type": "video"}, {"id": "a", "type": "audio"}],
                    "clips": [{"type": kind, "trackId": track, "source": str(path), "start": 0, "end": duration,
                               "timelineStart": 0, "timelineDuration": duration} for kind, track, path in (("video", "v", video), ("audio", "a", audio))]}
            manifest, output = work / "project.json", work / "output.mp4"
            manifest.write_text(json.dumps(task), encoding="utf-8")
            render(manifest, output)
            info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-count_frames", "-show_entries", "stream=codec_type,duration,nb_read_frames", "-of", "json", str(output)]))
            streams = {stream["codec_type"]: stream for stream in info["streams"]}
            self.assertEqual(int(streams["video"]["nb_read_frames"]), 90)
            self.assertAlmostEqual(float(streams["video"]["duration"]), duration, places=2)
            self.assertAlmostEqual(float(streams["audio"]["duration"]), duration, places=2)

    def test_video_rotation_metadata(self):
        with tempfile.TemporaryDirectory(prefix="native-timeline-rotation-") as directory:
            work = Path(directory)
            source, rotated = work / "source.mp4", work / "rotated.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=24:d=1", "-c:v", "libx264", str(source)], check=True)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-display_rotation", "90", "-i", str(source), "-c", "copy", str(rotated)], check=True)
            task = {"version": 1, "mode": "video", "frame_rate": 24, "timeline_start": 0, "timeline_end": 1,
                    "tracks": [{"id": "v", "type": "video"}], "clips": [{"type": "video", "trackId": "v", "source": str(rotated),
                    "start": 0, "end": 1, "timelineStart": 0, "timelineDuration": 1}]}
            manifest, output = work / "project.json", work / "output.mp4"
            manifest.write_text(json.dumps(task), encoding="utf-8")
            render(manifest, output)
            def frame(path):
                return subprocess.check_output(["ffmpeg", "-v", "error", "-ss", "0.5", "-i", str(path), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
            expected, actual = frame(rotated), frame(output)
            self.assertEqual(len(actual), 90 * 160 * 3)
            self.assertEqual(len(actual), len(expected))
            self.assertLess(sum(abs(a-b) for a, b in zip(actual, expected)) / len(actual), 10)

    def test_top_video_track_takes_precedence(self):
        with tempfile.TemporaryDirectory(prefix="native-timeline-layers-") as directory:
            work = Path(directory)
            for color in ("red", "blue"):
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                                f"color={color}:s=160x90:r=24:d=3", "-c:v", "libx264", str(work / f"{color}.mp4")], check=True)
            task = {"version": 1, "mode": "video", "frame_rate": 24, "timeline_start": 0, "timeline_end": 3,
                    "tracks": [{"id": "top", "type": "video"}, {"id": "bottom", "type": "video"}],
                    "clips": [{"type": "video", "trackId": "bottom", "source": str(work / "red.mp4"), "start": 0, "end": 3, "timelineStart": 0, "timelineDuration": 3},
                              {"type": "video", "trackId": "top", "source": str(work / "blue.mp4"), "start": 0, "end": 1, "timelineStart": 1, "timelineDuration": 1}]}
            manifest, output = work / "project.json", work / "output.mp4"
            manifest.write_text(json.dumps(task), encoding="utf-8")
            render(manifest, output)
            for time, channel in ((.5, 0), (1.5, 2), (2.5, 0)):
                pixel = subprocess.check_output(["ffmpeg", "-v", "error", "-ss", str(time), "-i", str(output),
                                                 "-frames:v", "1", "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
                self.assertGreater(pixel[channel], 200)

    def test_audio_source_with_nonzero_start_timestamp(self):
        with tempfile.TemporaryDirectory(prefix="native-timeline-offset-") as directory:
            work = Path(directory)
            source = work / "offset.mka"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-itsoffset", "5", "-f", "lavfi", "-i",
                            "sine=frequency=880:sample_rate=48000:duration=10", "-c:a", "flac", str(source)], check=True)
            task = {"version": 1, "mode": "audio", "timeline_start": 0, "timeline_end": 1,
                    "tracks": [{"id": "a1", "type": "audio"}],
                    "clips": [{"type": "audio", "trackId": "a1", "source": str(source), "start": 8, "end": 9,
                               "timelineStart": 0, "timelineDuration": 1}]}
            manifest, output = work / "project.json", work / "output.wav"
            manifest.write_text(json.dumps(task), encoding="utf-8")
            render(manifest, output)
            audio = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(output), "-ac", "1", "-f", "s16le", "-"])
            samples = struct.unpack("<" + "h" * (len(audio) // 2), audio)
            self.assertGreater(max(abs(value) for value in samples), 1000)

    def test_video_audio_tracks_and_boundaries(self):
        with tempfile.TemporaryDirectory(prefix="native-timeline-test-") as directory:
            work = Path(directory)
            def command(*args):
                return subprocess.check_output(args, stderr=subprocess.PIPE)
            for color, size in (("red", "160x90"), ("blue", "90x90")):
                command("ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color={color}:s={size}:r=24:d=1", "-c:v", "libx264", str(work / f"{color}.mp4"))
            for frequency in (440, 880, 1320):
                command("ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency={frequency}:sample_rate=48000:duration=3", str(work / f"音频{frequency}.wav"))
            clips = [
                {"type": "video", "trackId": "v1", "source": str(work / f"{color}.mp4"), "start": 0, "end": 1, "timelineStart": start, "timelineDuration": 1}
                for color, start in (("red", 0), ("blue", 2))
            ]
            for frequency, start, length, track in ((440, .25, 2, "a1"), (880, .75, 1, "a2"), (1320, .25, 2, "muted")):
                clips.append({"type": "audio", "trackId": track, "source": str(work / f"音频{frequency}.wav"), "start": 0, "end": 3, "timelineStart": start, "timelineDuration": length})
            task = {"version": 1, "mode": "video", "frame_rate": 24, "timeline_start": 0, "timeline_end": 3,
                    "tracks": [{"id": "v1", "type": "video"}, {"id": "a1", "type": "audio"}, {"id": "a2", "type": "audio"}, {"id": "muted", "type": "audio", "muted": True}], "clips": clips}
            manifest, output = work / "时间线.json", work / "输出.mp4"
            manifest.write_text(json.dumps(task, ensure_ascii=False), encoding="utf-8")
            render(manifest, output)
            info = json.loads(command("ffprobe", "-v", "error", "-count_frames", "-show_entries", "stream=codec_type,duration,nb_read_frames", "-of", "json", str(output)))
            streams = {stream["codec_type"]: stream for stream in info["streams"]}
            self.assertEqual(int(streams["video"]["nb_read_frames"]), 72)
            self.assertAlmostEqual(float(streams["audio"]["duration"]), 3, places=2)
            def pixel(time, x=80):
                return list(command("ffmpeg", "-v", "error", "-ss", str(time), "-i", str(output), "-frames:v", "1", "-vf", f"crop=2:2:{x}:44,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"))
            self.assertGreater(pixel(.5)[0], 200)
            self.assertLess(max(pixel(1.5)), 10)
            self.assertGreater(pixel(2.5)[2], 200)
            self.assertLess(max(pixel(2.5, 0)), 10)
            audio = command("ffmpeg", "-v", "error", "-i", str(output), "-map", "0:a:0", "-ac", "1", "-f", "s16le", "-")
            samples = struct.unpack("<" + "h" * (len(audio) // 2), audio)
            def amplitude(time, frequency):
                first, count = round(time * 48000), 4800
                return 2 * abs(sum(samples[first+i] * complex(math.cos(-2*math.pi*frequency*i/48000), math.sin(-2*math.pi*frequency*i/48000)) for i in range(count))) / count
            self.assertGreater(amplitude(.4, 440), 1000)
            self.assertGreater(amplitude(1, 440), 1000)
            self.assertGreater(amplitude(1, 880), 1000)
            self.assertLess(amplitude(1, 1320), 100)
            self.assertLess(amplitude(2.5, 440), 100)

            # Exercise the native spatial/color graph and retimed keyframed audio.
            clips[0]["motion"] = {"x": 25, "scale": 100, "rotation": 0}
            clips[0]["grade"] = {"brightness": 50}
            clips[2].update(speed=2, timelineDuration=1.4,
                            volumeKeyframes=[{"time": 0, "value": -24}, {"time": 1, "value": 0}])
            manifest.write_text(json.dumps(task, ensure_ascii=False), encoding="utf-8")
            render(manifest, output)
            self.assertLess(max(pixel(.5, 0)), 10)
            self.assertGreater(pixel(.5)[0], 80)
            self.assertLess(pixel(.5)[0], 180)
            audio = command("ffmpeg", "-v", "error", "-i", str(output), "-map", "0:a:0", "-ac", "1", "-f", "s16le", "-")
            samples = struct.unpack("<" + "h" * (len(audio) // 2), audio)
            self.assertGreater(amplitude(1.35, 440), amplitude(.35, 440) * 5)


if __name__ == "__main__":
    unittest.main()
