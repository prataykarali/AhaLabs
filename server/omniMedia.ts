import { GoogleGenAI } from '@google/genai';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MEDIA_DIR = path.resolve(process.cwd(), 'public/assets/media');
const PUBLIC_FRAMES_ROOT = path.resolve(process.cwd(), 'public/frames');
const FRAMES_ROOT = fs.existsSync(PUBLIC_FRAMES_ROOT)
  ? PUBLIC_FRAMES_ROOT
  : path.resolve(process.cwd(), 'dist/frames');

export interface FramesManifest {
  homeFrames: string[];
  roadmapsFrames: string[];
  collegeFrames: string[];
  heroVideoUrl: string;
  roadmapsVideoUrl: string;
  collegeVideoUrl: string;
  omniConfigured: boolean;
}

function readWebpDir(subdir: string): string[] {
  const dir = path.join(FRAMES_ROOT, subdir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /^frame_\d+\.webp$/i.test(name))
    .sort()
    .map((name) => `/frames/${subdir}/${name}`);
}

export function getFramesManifest(): FramesManifest {
  return {
    homeFrames: readWebpDir('home'),
    roadmapsFrames: readWebpDir('roadmaps'),
    collegeFrames: readWebpDir('college'),
    heroVideoUrl: '/assets/media/hero-pixar.mp4',
    roadmapsVideoUrl: '/assets/media/roadmaps-pixar.mp4',
    collegeVideoUrl: '/assets/media/college-pixar.mp4',
    omniConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
  };
}

export async function extractVideoBufferToFrames(
  videoBuffer: Buffer,
  targetSlug: string,
  fps = 24,
  maxFrames = 180
): Promise<{ videoUrl: string; frames: string[] }> {
  const safeSlug = targetSlug.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'omni_clip';
  const clipDir = path.join(MEDIA_DIR, 'custom', safeSlug);
  const framesDir = path.join(clipDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });

  const videoPath = path.join(clipDir, 'clip.mp4');
  fs.writeFileSync(videoPath, videoBuffer);

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      videoPath,
      '-vf',
      `fps=${Math.max(8, Math.min(30, fps))},scale=1440:-1:flags=lanczos`,
      '-c:v',
      'libwebp',
      '-lossless',
      '0',
      '-q:v',
      '76',
      '-preset',
      'picture',
      '-frames:v',
      String(Math.max(12, Math.min(240, maxFrames))),
      path.join(framesDir, 'frame_%04d.webp'),
    ],
    { timeout: 60_000 }
  );

  const frames = fs
    .readdirSync(framesDir)
    .filter((name) => /^frame_\d+\.webp$/i.test(name))
    .sort()
    .map((name) => `/assets/media/custom/${safeSlug}/frames/${name}`);

  return {
    videoUrl: `/assets/media/custom/${safeSlug}/clip.mp4`,
    frames,
  };
}

export async function generateOmniVideoAndFrames(params: {
  prompt: string;
  aspectRatio?: '16:9' | '9:16';
  durationSeconds?: number;
}): Promise<{
  ok: boolean;
  reason?: string;
  videoUrl: string;
  frames: string[];
}> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const manifest = getFramesManifest();
    return {
      ok: false,
      reason: 'GEMINI_API_KEY is not configured in server environment; using bundled Pixar WebP sequence.',
      videoUrl: manifest.heroVideoUrl,
      frames: manifest.homeFrames,
    };
  }

  const ai = new GoogleGenAI({ apiKey });
  const durationClamped = Math.max(4, Math.min(10, Math.round(params.durationSeconds ?? 6)));

  const interaction = await ai.interactions.create(
    {
      model: 'gemini-omni-1.2-flash',
      input: params.prompt.slice(0, 1200),
      background: false,
      store: false,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: params.aspectRatio ?? '16:9',
        duration: `${durationClamped}s`,
        resolution: '720p',
      },
    },
    { timeout: 300_000 }
  );

  const videoPart = interaction.output_video;
  if (!videoPart?.data) {
    throw new Error('Omni Flash completed without returning inline video data.');
  }

  const videoBuffer = Buffer.from(videoPart.data, 'base64');
  const slug = `omni_${Date.now()}`;
  const extracted = await extractVideoBufferToFrames(videoBuffer, slug, 24, 180);

  return {
    ok: true,
    videoUrl: extracted.videoUrl,
    frames: extracted.frames,
  };
}
