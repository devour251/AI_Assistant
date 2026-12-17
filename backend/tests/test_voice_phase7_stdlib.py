import base64
import io
import math
import struct
import sys
import unittest
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.voice.engine import VoiceEngineRegistry  # noqa: E402
from app.voice.noise_filter import (  # noqa: E402
    create_synthetic_tone_wav,
    evaluate_audio_payload,
    evaluate_transcript_quality,
    strip_markdown_for_speech,
)
from app.voice.types import SttRequest, TtsRequest, VoiceEngineError  # noqa: E402
from app.voice.wake_word import extract_wake_word_command, is_valid_wake_word_phrase  # noqa: E402


def _make_noise_wav_b64() -> str:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        seed = 4242
        frames = bytearray()
        for _ in range(8000):
            seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF
            val = ((seed / 0x7FFFFFFF) * 2.0 - 1.0) * 0.25
            frames.extend(struct.pack("<h", round(val * 32767)))
        wf.writeframes(bytes(frames))
    return base64.b64encode(buf.getvalue()).decode("ascii")


class Phase7VoiceTests(unittest.TestCase):
    def test_wav_signal_quality_filters_silence_and_noise(self) -> None:
        silent_b64 = base64.b64encode(create_synthetic_tone_wav(400, 440.0, 0.0)).decode("ascii")
        silent_eval = evaluate_audio_payload(silent_b64, "audio/wav", True)
        self.assertFalse(silent_eval.valid)
        self.assertEqual(silent_eval.reasonCode, "no_speech")

        noisy_eval = evaluate_audio_payload(_make_noise_wav_b64(), "audio/wav", True)
        self.assertFalse(noisy_eval.valid)
        self.assertEqual(noisy_eval.reasonCode, "background_noise")

        clean_b64 = base64.b64encode(create_synthetic_tone_wav(450, 440.0, 0.25)).decode("ascii")
        clean_eval = evaluate_audio_payload(clean_b64, "audio/wav", True)
        self.assertTrue(clean_eval.valid)
        self.assertIsNotNone(clean_eval.metrics)

    def test_transcript_quality_and_tts_sanitizer(self) -> None:
        unclear = evaluate_transcript_quality("[INAUDIBLE]", 0.9, True)
        self.assertFalse(unclear["accepted"])
        self.assertEqual(unclear["errorCode"], "unclear_speech")

        low_conf = evaluate_transcript_quality("open form", 0.2, True)
        self.assertFalse(low_conf["accepted"])

        clean = evaluate_transcript_quality("  Apply for a student bus pass  ", 0.94, True)
        self.assertTrue(clean["accepted"])
        self.assertEqual(clean["cleanedTranscript"], "Apply for a student bus pass")

        spoken = strip_markdown_for_speech("**Notice:** Click [Review](http://localhost) and `confirm`.")
        self.assertEqual(spoken, "Notice: Click Review and confirm.")

    def test_voice_engine_registry_stt_and_tts(self) -> None:
        registry = VoiceEngineRegistry()
        mock_engine = registry.get("mock")
        self.assertIsNotNone(mock_engine)

        res = mock_engine.transcribe(
            SttRequest(
                audioBase64=base64.b64encode(create_synthetic_tone_wav(400, 440.0, 0.22)).decode("ascii"),
                clientTranscript="I want to apply for a student bus pass",
                confidence=0.95,
            )
        )
        self.assertTrue(res.ok)
        self.assertEqual(res.transcript, "I want to apply for a student bus pass")

        with self.assertRaises(VoiceEngineError) as ctx:
            mock_engine.transcribe(SttRequest(simulatedScenario="timeout"))
        self.assertEqual(ctx.exception.code, "recognition_timeout")

        tts = mock_engine.synthesize(TtsRequest(text="Hello **student**!"))
        self.assertTrue(tts.ok)
        self.assertEqual(tts.speechText, "Hello student!")
        self.assertIsNotNone(tts.audioBase64)
        self.assertTrue(base64.b64decode(tts.audioBase64).startswith(b"RIFF"))

        local_engine = registry.get("local")
        self.assertIsNotNone(local_engine)
        local_tts = local_engine.synthesize(TtsRequest(text="Local speech ready."))
        self.assertTrue(local_tts.useLocalTts)

    def test_configurable_wake_word_matching(self) -> None:
        self.assertTrue(is_valid_wake_word_phrase("hey assistant"))
        self.assertFalse(is_valid_wake_word_phrase("ok"))

        exact = extract_wake_word_command("Hey assistant!", "hey assistant")
        self.assertTrue(exact.detected)
        self.assertTrue(exact.exactWakeOnly)
        self.assertEqual(exact.commandText, "")

        with_cmd = extract_wake_word_command("Hey, assistant open bus pass portal", "hey assistant")
        self.assertTrue(with_cmd.detected)
        self.assertFalse(with_cmd.exactWakeOnly)
        self.assertEqual(with_cmd.commandText, "open bus pass portal")

        custom = extract_wake_word_command("Computer explain bonafide certificate", "computer")
        self.assertTrue(custom.detected)
        self.assertEqual(custom.commandText, "explain bonafide certificate")

        unrelated = extract_wake_word_command("fill my college name now", "hey assistant")
        self.assertFalse(unrelated.detected)


if __name__ == "__main__":
    unittest.main()
