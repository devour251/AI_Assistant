# NEXT_STEPS.md

**For the next session, read `docs/PROJECT_STATE.md` first, then this file.**

## Immediate (Owner Action — Verify Phase 7)
1. **Test Phase 7 Voice Interaction**:
   - Open **Settings → Voice & Audio** (or click **Allow Microphone** on the voice bar in **Chat** / **Tasks**) to grant microphone access explicitly. Notice the assistant never listens silently until permission is granted.
   - Switch between **Text** and **Voice** using the segmented control in **Chat** or **Tasks**. Speak a question or click **Mic** to run `"I want to apply for a student bus pass"`, verify the live visual listening bars and interim transcript appear, and hear the assistant read back answers, field questions, and permission prompts automatically (or click **Read Aloud** on any reply).
   - Click **Stop Speaking** (or say `"stop speaking"`, or press the mic button) mid-utterance to verify immediate TTS interruption, and confirm silence or background noise shows a clear non-crashing recovery prompt.
   - Optionally open **Settings → Voice & Audio**, enable **Optional Wake-Word Activation**, set a custom phrase (e.g., `"hey nova"`), and confirm spoken wake-word triggers capture your command hands-free while turning off mic permission disables wake word automatically.
2. **Approve Phase 7** before moving to Phase 8.

## Next Development Session (After Phase 7 Approval) — Phase 8: Security Hardening & Stability Audit
- Perform a dedicated end-to-end security review, prompt-injection defense stress test, credential/log redaction audit, permission boundary verification, and memory/resource stability check across Node, Python, and Tauri layers (`NFR-1`–`NFR-14`).
