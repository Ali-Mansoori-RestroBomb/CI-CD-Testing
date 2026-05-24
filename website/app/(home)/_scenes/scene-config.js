/**
 * Single source of truth for all 8 scenes.
 *
 * Each scene has a `beats[]` array — staged text reveals choreographed against
 * scroll progress through the scene's 300vh pinned section. Each beat fades
 * in, holds, fades out at its own scroll window. The video underneath scrubs
 * continuously throughout. This is what makes the experience feel like
 * scrollytelling and not just "video on scroll".
 *
 * Beat shape: {
 *   text: string,
 *   range: [inStart, holdStart, holdEnd, outEnd]  // scroll progress 0-1
 *   size: "huge" | "large" | "medium"
 *   position: "center" | "lower" | "upper"
 *   tone: "primary" | "diegetic" | "accent"
 * }
 *
 * `narrative` (legacy) is kept as the sr-only h2 for crawlers + screen readers.
 */
export const SCENES = [
  {
    id: "01",
    kind: "video",
    chapter: "Before",
    narrative: "Friday, 9:14 PM. You're already losing tables you don't have.",
    particles: "rain",
    video: {
      mp4: "/videos/scenes/scene-01.mp4",
      webm: "/videos/scenes/scene-01.webm",
      poster: "/images/scenes/scene-01-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-01.mp4", type: "video" },
    beats: [
      { text: "Friday.", range: [0.10, 0.18, 0.26, 0.32], size: "huge", position: "center", tone: "primary" },
      { text: "9:14 PM.", range: [0.30, 0.36, 0.44, 0.50], size: "huge", position: "center", tone: "primary" },
      { text: "“Sir, 20 minute aur.”", range: [0.50, 0.56, 0.66, 0.72], size: "medium", position: "lower", tone: "diegetic" },
      { text: "You're already losing tables you don't have.", range: [0.72, 0.80, 0.88, 0.94], size: "large", position: "lower", tone: "primary" },
    ],
  },
  {
    id: "02",
    kind: "video",
    chapter: "Before",
    narrative: "One wrong order. One angry table. One refund you'll eat.",
    particles: null,
    video: {
      mp4: "/videos/scenes/scene-02.mp4",
      webm: "/videos/scenes/scene-02.webm",
      poster: "/images/scenes/scene-02-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-02.mp4", type: "video" },
    beats: [
      { text: "One mistake.", range: [0.10, 0.18, 0.28, 0.34], size: "huge", position: "center", tone: "primary" },
      { text: "“Bhaiya, ye nahi mangaya tha.”", range: [0.40, 0.48, 0.60, 0.66], size: "medium", position: "lower", tone: "diegetic" },
      { text: "One refund you'll eat.", range: [0.70, 0.78, 0.88, 0.94], size: "large", position: "lower", tone: "primary" },
    ],
  },
  {
    id: "03",
    kind: "video",
    chapter: "Before",
    narrative: "Twelve tickets behind. The kitchen can't see what's coming next.",
    particles: "steam",
    video: {
      mp4: "/videos/scenes/scene-03.mp4",
      webm: "/videos/scenes/scene-03.webm",
      poster: "/images/scenes/scene-03-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-03.mp4", type: "video" },
    beats: [
      { text: "Twelve tickets behind.", range: [0.10, 0.18, 0.30, 0.36], size: "huge", position: "center", tone: "primary" },
      { text: "“Table 7 ka kahan hai!”", range: [0.40, 0.48, 0.60, 0.66], size: "medium", position: "upper", tone: "diegetic" },
      { text: "The kitchen can't see what's coming next.", range: [0.70, 0.78, 0.88, 0.94], size: "large", position: "lower", tone: "primary" },
    ],
  },
  {
    id: "04",
    kind: "still",
    chapter: "Before",
    narrative: "Three hours after closing. The numbers still don't add up.",
    particles: "lamp-flicker",
    still: { src: "/images/scenes/scene-04-hero.webp", kenBurns: "in" },
    ambient: { src: "/images/scenes/scene-04-hero.webp", type: "image" },
    beats: [
      { text: "11:47 PM.", range: [0.10, 0.18, 0.28, 0.34], size: "huge", position: "center", tone: "primary" },
      { text: "Three hours after closing.", range: [0.40, 0.48, 0.60, 0.66], size: "large", position: "center", tone: "primary" },
      { text: "The numbers still don't add up.", range: [0.70, 0.78, 0.88, 0.94], size: "large", position: "lower", tone: "primary" },
    ],
  },
  {
    id: "05",
    kind: "still",
    chapter: "After",
    narrative: "No app. No queue. No waiter waiting on you.",
    particles: null,
    still: { src: "/images/scenes/scene-05-hero.webp", kenBurns: "in" },
    ambient: { src: "/images/scenes/scene-05-hero.webp", type: "image" },
    beats: [
      { text: "No app.", range: [0.10, 0.18, 0.30, 0.36], size: "huge", position: "center", tone: "accent" },
      { text: "No queue.", range: [0.36, 0.44, 0.56, 0.62], size: "huge", position: "center", tone: "accent" },
      { text: "No waiter waiting on you.", range: [0.62, 0.70, 0.84, 0.92], size: "large", position: "lower", tone: "primary" },
    ],
  },
  {
    id: "06",
    kind: "video",
    chapter: "After",
    narrative: "Every order. Every station. Every second accounted for.",
    particles: "steam",
    video: {
      mp4: "/videos/scenes/scene-06.mp4",
      webm: "/videos/scenes/scene-06.webm",
      poster: "/images/scenes/scene-06-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-06.mp4", type: "video" },
    beats: [
      { text: "Every order.", range: [0.10, 0.18, 0.26, 0.32], size: "huge", position: "center", tone: "accent" },
      { text: "Every station.", range: [0.32, 0.40, 0.48, 0.54], size: "huge", position: "center", tone: "accent" },
      { text: "Every second accounted for.", range: [0.58, 0.66, 0.84, 0.92], size: "large", position: "lower", tone: "primary" },
    ],
  },
  {
    id: "07",
    kind: "still",
    chapter: "After",
    narrative: "The AI watches what you can't. Stock. Trends. Tomorrow's prep.",
    particles: null,
    still: { src: "/images/scenes/scene-07-hero.webp", kenBurns: "out" },
    ambient: { src: "/images/scenes/scene-07-hero.webp", type: "image" },
    beats: [
      { text: "The AI watches what you can't.", range: [0.10, 0.18, 0.30, 0.36], size: "large", position: "center", tone: "primary" },
      { text: "Stock. Trends.", range: [0.40, 0.48, 0.58, 0.64], size: "huge", position: "center", tone: "accent" },
      { text: "Tomorrow's prep.", range: [0.66, 0.74, 0.86, 0.92], size: "huge", position: "lower", tone: "accent" },
    ],
  },
  {
    id: "08",
    kind: "video",
    chapter: "After",
    narrative: "Friday closed at 11:30. Numbers already done. So is the chai.",
    particles: "lamp-flicker",
    video: {
      mp4: "/videos/scenes/scene-08.mp4",
      webm: "/videos/scenes/scene-08.webm",
      poster: "/images/scenes/scene-08-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-08.mp4", type: "video" },
    beats: [
      { text: "Friday closed at 11:30.", range: [0.10, 0.18, 0.30, 0.36], size: "large", position: "center", tone: "primary" },
      { text: "Numbers already done.", range: [0.40, 0.48, 0.60, 0.66], size: "large", position: "center", tone: "primary" },
      { text: "So is the chai.", range: [0.70, 0.78, 0.88, 0.94], size: "huge", position: "lower", tone: "accent" },
    ],
  },
];
