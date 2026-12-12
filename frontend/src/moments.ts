export interface Feature {
  time: number;
  rms: number;
  motion: number;
  brightness: number;
  hud: number;
  focus: string;
}
export interface Signal {
  time: number;
  audio: number;
  visual: number;
  flash: boolean;
  hud: number;
  score: number;
  focus: string;
}
export interface Clip {
  id: string;
  start: number;
  end: number;
  peak: number;
  score: number;
  enabled: boolean;
  scene: string;
  sceneOverride?: string;
  cue: string;
  commentary?: string;
}
export const personas = [
  "Hype Esports Caster",
  "Tactical Analyst",
  "Documentary Storyteller",
  "Meme/Montage Mode",
];
export const voices = ["Neural voice", "Captions only", "Game audio only"];
export const speakers = [
  { id: 2, label: "Bright" },
  { id: 0, label: "Calm" },
  { id: 3, label: "Deep" },
];
export const scenes = [
  "Race",
  "Football",
  "Basketball",
  "Fighting",
  "Arena",
  "First person",
  "Third person",
  "Platformer",
  "Menu",
  "Results",
];
export interface Match {
  id: string;
  name: string;
  duration: number;
  audio: boolean;
  clips: Clip[];
  signals: Signal[];
  persona: string;
  aspect: string;
  voice: string;
  speaker: number;
  sceneWarning?: string;
}

export function measure(
  time: number,
  frame: Uint8Array,
  previous: Uint8Array | undefined,
  block: Int16Array,
): Feature {
  let motion = 0,
    hud = 0,
    brightness = 0,
    power = 0;
  const band = frame.length / 6;
  const zones = [0, 0, 0];
  for (let i = 0; i < frame.length; i++) {
    const change = previous ? frame[i] - previous[i] : 0;
    brightness += change;
    if (i < band || i >= frame.length - band) hud += Math.abs(change);
    else {
      motion += Math.abs(change);
      zones[Math.floor(((i % 64) * 3) / 64)] += Math.abs(change);
    }
  }
  for (const sample of block) power += (sample / 32768) ** 2;
  // Only call out a side if most of the non-HUD change is actually there.
  const dominant = zones.findIndex((value) => value > motion * 0.58);
  return {
    focus: ["left", "center", "right"][dominant] ?? "",
    time,
    rms: Math.sqrt(power / Math.max(1, block.length)),
    motion: motion / (4 * band),
    hud: hud / (2 * band),
    brightness: brightness / frame.length,
  };
}

function median(values: number[]) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}
const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function score(features: Feature[]): Signal[] {
  // Compare each sample to the surrounding 8 seconds. Absolute floors keep compression noise quiet.
  return features.map((f, i) => {
    const neighborhood = features.slice(Math.max(0, i - 16), i + 17);
    const base = median(neighborhood.map((v) => v.motion));
    const typical = median(neighborhood.map((v) => v.rms));
    const prior = features[i - 1] ?? f;
    const audio = clamp(
      (f.rms - typical + 0.45 * Math.max(0, f.rms - prior.rms)) /
        Math.max(0.065, typical * 1.7),
    );
    const visual = clamp((f.motion - base) / Math.max(15, base * 1.25));
    const hud = clamp(
      (f.hud - median(neighborhood.map((v) => v.hud)) - 0.6 * f.motion) / 20,
    );
    const flash =
      f.brightness > 20 &&
      features.slice(i + 1, i + 4).some((next) => next.brightness < -12);
    // A lone discontinuity with no continuation is usually a cut or a menu transition.
    const sustained =
      features
        .slice(Math.max(0, i - 2), i + 3)
        .filter((v) => v.motion > base + 6).length >= 2;
    const action = visual * (sustained || flash || audio > 0.35 ? 1 : 0.33);
    const value =
      0.6 * Math.max(action, audio) +
      0.28 * Math.min(action, audio) +
      0.12 * hud +
      (flash ? 0.13 : 0);
    return {
      time: f.time,
      audio,
      visual,
      focus: f.focus,
      flash,
      hud,
      score: Math.round(100 * clamp(value)),
    };
  });
}

export function sequence(rows: Signal[], duration: number): Clip[] {
  const candidates: Clip[] = [];
  for (const [i, row] of rows.entries()) {
    if (
      row.score < 48 ||
      row.score < (rows[i - 1]?.score ?? 0) ||
      row.score <= (rows[i + 1]?.score ?? 0)
    )
      continue;
    const start = Math.max(0, row.time - 4),
      end = Math.min(duration, row.time + 3);
    const cue = row.flash
      ? "Flash"
      : row.visual > 0.55 && row.audio > 0.48
        ? "Impact"
        : row.audio > row.visual
          ? "Audio surge"
          : "Motion burst";
    const previous = candidates.at(-1);
    if (previous && start <= previous.end) {
      previous.end = Math.max(previous.end, end);
      if (row.score > previous.score)
        Object.assign(previous, { peak: row.time, score: row.score, cue });
    } else {
      candidates.push({
        id: "",
        start,
        end,
        peak: row.time,
        score: row.score,
        enabled: true,
        scene: "",
        cue,
      });
    }
  }
  const limit = Math.min(12, Math.max(1, Math.ceil(duration / 10)));
  const clips = candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .sort((a, b) => a.start - b.start);
  // A source with no strong peaks stays editable as a single unannotated range.
  if (!clips.length)
    clips.push({
      id: "",
      start: 0,
      end: duration,
      peak: 0,
      score: 0,
      enabled: true,
      scene: "",
      cue: "Full recording",
    });
  return clips.map((clip, i) => ({ ...clip, id: "c" + (i + 1) }));
}

export function title(clip: Clip) {
  if (!clip.score || clip.peak < clip.start || clip.peak >= clip.end)
    return clip.score ? "Custom trim" : "Full recording";
  return (clip.sceneOverride ?? clip.scene) || clip.cue;
}

const observations: Record<string, string[]> = {
  Race: [
    "Watch the road as the pace picks up!",
    "Keep an eye on that racing line.",
    "The track comes alive here.",
    "Blink and you miss that stretch.",
  ],
  Football: [
    "Watch how quickly the play moves!",
    "Look at the space around the ball.",
    "The pace on the pitch changes here.",
    "Good luck keeping up with that ball.",
  ],
  Basketball: [
    "Things are moving fast on court!",
    "Watch the spacing on the court.",
    "The play gathers speed here.",
    "Try keeping up with that play.",
  ],
  Fighting: [
    "Watch this exchange!",
    "Keep an eye on the spacing.",
    "The rhythm of the fight changes.",
    "That escalated quickly.",
  ],
  Arena: [
    "Look at the action on the map!",
    "Watch the movement around the map.",
    "The action builds across the map.",
    "There goes the quiet part.",
  ],
  "First person": [
    "Look how fast the view changes!",
    "Watch the center of the screen.",
    "The view shifts in an instant.",
    "Did you catch that?",
  ],
  "Third person": [
    "Watch that movement!",
    "Keep an eye on the player's position.",
    "The pace changes around the player.",
    "Try keeping up with that.",
  ],
  Platformer: [
    "Watch the timing here!",
    "Watch where the character moves next.",
    "The pace picks up here.",
    "That takes some timing.",
  ],
  Flash: [
    "Look at that flash!",
    "Watch the flash in the middle of the play.",
    "A flash fills the screen.",
    "Who turned the lights on?",
  ],
  Impact: [
    "Hear that? Right as the picture shifts!",
    "The sound and movement hit together.",
    "The sound rises with the action.",
    "That one came with sound effects.",
  ],
  "Audio surge": [
    "Listen to that!",
    "Listen for the change in volume.",
    "The sound swells here.",
    "Headphone users heard that one.",
  ],
  "Motion burst": [
    "Watch how fast that moves!",
    "Watch the sudden change of pace.",
    "Everything speeds up here.",
    "I had to watch that twice.",
  ],
};

function suggestions(clip: Clip, style: number, signals: Signal[]) {
  const options: string[] = [];
  const scene = clip.sceneOverride ?? clip.scene;
  if (scene === "Menu" || scene === "Results") return [];
  const nearby = signals.filter(
    (s) =>
      s.time >= clip.start &&
      s.time < clip.end &&
      Math.abs(s.time - clip.peak) <= 1.5,
  );
  const focus = nearby.find((s) => s.time === clip.peak)?.focus;
  if (
    clip.cue === "Flash" &&
    nearby.some((s) => s.flash && Math.abs(s.time - clip.peak) >= 0.5)
  ) {
    options.push(
      [
        "Back to back flashes!",
        "Watch for the second flash.",
        "The screen lights up twice in quick succession.",
        "Was one flash really not enough?",
      ][style],
    );
  }
  if (
    focus &&
    clip.cue !== "Audio surge" &&
    nearby.filter((s) => s.focus === focus && s.visual > 0.45).length >= 2
  ) {
    const where = focus === "center" ? "in the middle" : "on the " + focus;
    options.push(
      [
        "Look at the movement " + where + "!",
        "Watch the movement " + where + ".",
        "The action builds " + where + ".",
        "Did you catch that " + where + "?",
      ][style],
    );
  }
  if (scene === "Race" && clip.cue === "Flash") {
    options.push(
      [
        "A flash across the track!",
        "Watch the track light up.",
        "For a moment, the whole road lights up.",
        "That track just lit up.",
      ][style],
    );
  }
  if (clip.cue === "Flash" && scene !== "Race")
    return [...options, observations.Flash[style]];
  if (scene && clip.cue !== "Audio surge" && observations[scene])
    options.push(observations[scene][style]);
  if (observations[clip.cue]) options.push(observations[clip.cue][style]);
  return options;
}

export function wordLimit(clip: Clip) {
  return Math.min(35, Math.floor((clip.end - clip.start) * 2.1));
}

export function commentary(match: Match, target: Clip) {
  if (match.voice === "Game audio only") return "";
  const used = new Set<string>();
  for (const clip of match.clips) {
    if (!clip.enabled && clip !== target) continue;
    const budget = wordLimit(clip);
    const visible =
      clip.score > 0 && clip.peak >= clip.start && clip.peak < clip.end;
    const choices =
      visible && clip.end - clip.start >= 2.5
        ? suggestions(clip, personas.indexOf(match.persona), match.signals)
        : [];
    const line =
      clip.commentary?.trim() ??
      choices.find(
        (line) => line.split(/\s+/).length <= budget && !used.has(line),
      ) ??
      "";
    if (clip === target) return clip.commentary ?? line;
    used.add(line);
  }
  return "";
}
