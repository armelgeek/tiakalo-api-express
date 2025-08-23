import sys
import json
from silero_vad import load_silero_vad, read_audio, get_speech_timestamps

# Usage: python vad_to_json.py <audio_path> <output_json_path>

def main():
    if len(sys.argv) != 3:
        print("Usage: python vad_to_json.py <audio_path> <output_json_path>")
        sys.exit(1)
    audio_path = sys.argv[1]
    output_json = sys.argv[2]

    model = load_silero_vad()
    wav = read_audio(audio_path)
    speech_timestamps = get_speech_timestamps(wav, model, return_seconds=True)

    # Format: list of {"start": float, "end": float}
    segments = [
        {"start": float(seg["start"]), "end": float(seg["end"])}
        for seg in speech_timestamps
    ]

    with open(output_json, "w") as f:
        json.dump(segments, f, indent=2)

if __name__ == "__main__":
    main()
