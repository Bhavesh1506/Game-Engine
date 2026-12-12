"""Regenerate the baked CLIP text vectors. Requires numpy, tokenizers and onnxruntime."""

import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

# Encode synonyms separately so the browser needs only the visual encoder.
PROMPTS = {
    "Race": [
        "a racing video game, cars on a track seen from behind",
        "arcade racing car speeding down a neon road",
    ],
    "Football": [
        "a soccer video game on a green pitch with players",
        "a football match on a soccer field in FIFA",
    ],
    "Basketball": ["basketball players on a court in a basketball video game"],
    "Arena": [
        "a top down multiplayer battle arena video game with champions, lanes and health bars",
        "a League of Legends teamfight",
    ],
    "First person": [
        "a first person shooter video game with crosshairs in the middle",
        "an FPS video game screenshot from the player's point of view",
    ],
    "Third person": [
        "a third person action video game with a character viewed from behind",
        "a battle royale game seen from behind the player",
    ],
    "Fighting": ["two characters facing each other in a side view fighting video game with health bars"],
    "Platformer": ["a side scrolling platform video game with platforms to jump on"],
    "Menu": [
        "a game settings menu with text and buttons",
        "video game lobby or inventory menu screen",
        "a loading screen with a progress bar",
    ],
    "Results": [
        "a video game scoreboard with rows of player names and match statistics",
        "a post match results screen with scores and rankings",
    ],
    "Other": [
        "a computer desktop with text and windows",
        "a person talking to the camera",
        "a photograph of a landscape",
        "a blank screen with text",
        "a colorful abstract background",
    ],
}


def main(directory: Path) -> None:
    tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
    session = ort.InferenceSession(str(directory / "clip-text.onnx"))
    vectors = {}
    for label, prompts in PROMPTS.items():
        embeddings = []
        for text in prompts:
            ids = np.array([tokenizer.encode(text).ids], dtype=np.int64)
            vector = session.run(None, {"input_ids": ids})[0][0]
            embeddings.append(vector / np.linalg.norm(vector))
        mean = np.mean(embeddings, axis=0)
        vectors[label] = [round(float(x), 6) for x in mean / np.linalg.norm(mean)]
    Path("frontend/src/scenes.json").write_text(json.dumps(vectors), encoding="utf8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
