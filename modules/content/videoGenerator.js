/**
 * modules/content/videoGenerator.js
 *
 * Generates short-form video assets for TikTok slots. OpenAI Sora is the
 * primary provider. Generated videos are written to outputs/videos and can be
 * attached to Buffer posts if a public base URL is configured for those files.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const fse = require('fs-extra');
const config = require('../../config');
const logger = require('../../utils/logger');
const { today } = require('../../utils/fileWriter');

const OPENAI_VIDEO_ENDPOINT = 'https://api.openai.com/v1/videos';
let blobSdk = null;

function isVideoGenerationEnabled() {
  return config.video.enabled && config.video.provider === 'openai';
}

function slugify(value) {
  return String(value || 'video')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'video';
}

function guessExtension(contentType) {
  if (!contentType) return '.bin';
  if (contentType.includes('png')) return '.png';
  if (contentType.includes('webp')) return '.webp';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg';
  return '.bin';
}

function resolvePublicUrl(relativePath) {
  if (!config.video.publicBaseUrl) return null;
  const normalized = relativePath.split(path.sep).join('/');
  return `${config.video.publicBaseUrl.replace(/\/$/, '')}/${normalized}`;
}

function getBlobSdk() {
  if (blobSdk) return blobSdk;

  try {
    blobSdk = require('@vercel/blob');
    return blobSdk;
  } catch {
    return null;
  }
}

function isBlobUploadEnabled() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN) && Boolean(getBlobSdk());
}

function toBlobPath(relativePath) {
  const normalized = relativePath.split(path.sep).join('/');
  return `${config.video.blobPrefix.replace(/\/$/, '')}/${normalized}`;
}

async function cleanupOldLocalVideos() {
  const baseDir = path.resolve(config.outputs.videosDir);
  await fse.ensureDir(baseDir);
  const deleteAfterHours = Math.max(1, config.video.deleteAfterHours);
  const cutoff = Date.now() - (deleteAfterHours * 60 * 60 * 1000);
  const contentDir = path.resolve(config.outputs.contentDir);

  if (!await fse.pathExists(contentDir)) {
    return;
  }

  const manifestFiles = (await fse.readdir(contentDir))
    .filter(file => file.endsWith('.json'))
    .sort();

  const pathsToDelete = new Set();

  for (const manifestFile of manifestFiles) {
    const manifestPath = path.join(contentDir, manifestFile);
    let manifest;

    try {
      manifest = await fse.readJson(manifestPath);
    } catch (error) {
      logger.warn(`[videoGenerator] Could not parse manifest ${manifestPath}: ${error.message}`);
      continue;
    }

    const entries = manifest.videoAssets?.videos || [];
    for (const entry of entries) {
      if (entry.status !== 'completed' || !entry.asset) {
        continue;
      }

      const dueAtMs = entry.dueAt ? Date.parse(entry.dueAt) : NaN;
      if (!Number.isFinite(dueAtMs) || dueAtMs > cutoff) {
        continue;
      }

      if (entry.asset.localPath) pathsToDelete.add(entry.asset.localPath);
      if (entry.asset.thumbnailLocalPath) pathsToDelete.add(entry.asset.thumbnailLocalPath);
      if (entry.asset.blobUrl) pathsToDelete.add(entry.asset.blobUrl);
      if (entry.asset.thumbnailBlobUrl) pathsToDelete.add(entry.asset.thumbnailBlobUrl);
    }
  }

  for (const absolutePath of pathsToDelete) {
    if (/^https?:\/\//i.test(absolutePath)) {
      if (isBlobUploadEnabled()) {
        const { del } = getBlobSdk();
        await del(absolutePath, { token: process.env.BLOB_READ_WRITE_TOKEN });
        logger.info(`[videoGenerator] Removed expired blob ${absolutePath}`);
      }
      continue;
    }

    if (await fse.pathExists(absolutePath)) {
      await fse.remove(absolutePath);
      logger.info(`[videoGenerator] Removed expired asset ${absolutePath}`);
    }
  }
}

function buildSoraPrompt(slot, product) {
  const benefits = (product?.bullets || []).slice(0, 4).join('; ');
  const referenceImageLine = product?.image
    ? `Use the reference product image only to preserve product silhouette, color, and packaging consistency.`
    : 'Keep the product design consistent across shots.';

  return [
    'Create a premium vertical TikTok product marketing video for an ecommerce brand.',
    `Product: ${product?.title || slot.product}.`,
    `Category: ${product?.category || slot.category || 'general ecommerce'}.`,
    `Core hook: ${slot.content?.hook || ''}`,
    `Story beat: ${slot.content?.body || ''}`,
    `Call to action: ${slot.content?.cta || ''}`,
    benefits ? `Key selling points: ${benefits}.` : '',
    referenceImageLine,
    'Video style: polished direct-response ad, scroll-stopping first second, clean luxury lighting, fast but readable pacing, crisp macro detail, dynamic camera movement, subtle motion graphics energy, no watermarks, no on-screen UI.',
    'Structure: open with an eye-catching hero shot, show 2-3 benefit-driven product moments, finish with a strong purchase moment.',
    'Keep the subject fictional or generic. Do not depict any real public figure or copyrighted character.',
    'Output should feel native to TikTok and optimized for conversion.',
  ].filter(Boolean).join(' ');
}

async function fetchAsBlob(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not fetch reference asset: ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  return {
    blob: new Blob([arrayBuffer], { type: contentType }),
    contentType,
  };
}

async function createOpenAIVideoJob({ prompt, product }) {
  const headers = {
    Authorization: `Bearer ${config.openai.apiKey}`,
  };

  const hasReferenceImage = Boolean(product?.image);
  if (hasReferenceImage) {
    const formData = new FormData();
    formData.append('model', config.video.model);
    formData.append('prompt', prompt);
    formData.append('size', config.video.size);
    formData.append('seconds', String(config.video.seconds));

    const reference = await fetchAsBlob(product.image);
    formData.append(
      'input_reference',
      reference.blob,
      `reference${guessExtension(reference.contentType)}`
    );

    const response = await fetch(OPENAI_VIDEO_ENDPOINT, {
      method: 'POST',
      headers,
      body: formData,
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error?.message || `OpenAI video create failed: ${response.status}`);
    }

    return data;
  }

  const response = await fetch(OPENAI_VIDEO_ENDPOINT, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: config.video.model,
      prompt,
      size: config.video.size,
      seconds: config.video.seconds,
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error?.message || `OpenAI video create failed: ${response.status}`);
  }

  return data;
}

async function retrieveOpenAIVideo(videoId) {
  const response = await fetch(`${OPENAI_VIDEO_ENDPOINT}/${videoId}`, {
    headers: {
      Authorization: `Bearer ${config.openai.apiKey}`,
    },
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error?.message || `OpenAI video retrieve failed: ${response.status}`);
  }

  return data;
}

async function downloadOpenAIVideoContent(videoId, variant = 'video') {
  const response = await fetch(`${OPENAI_VIDEO_ENDPOINT}/${videoId}/content?variant=${variant}`, {
    headers: {
      Authorization: `Bearer ${config.openai.apiKey}`,
    },
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `OpenAI video download failed: ${response.status}`);
  }

  return {
    contentType: response.headers.get('content-type'),
    arrayBuffer: await response.arrayBuffer(),
  };
}

async function createVideoForSlot(slot, product, index) {
  const prompt = buildSoraPrompt(slot, product);
  const videoJob = await createOpenAIVideoJob({ prompt, product });
  let current = videoJob;

  while (current.status === 'queued' || current.status === 'in_progress') {
    await new Promise(resolve => setTimeout(resolve, config.video.pollIntervalMs));
    current = await retrieveOpenAIVideo(current.id);
  }

  if (current.status !== 'completed') {
    throw new Error(current.error?.message || `OpenAI video generation ended with status "${current.status}"`);
  }

  const dateDir = today();
  const timestamp = Date.now();
  const baseName = `${String(index + 1).padStart(2, '0')}-${slugify(slot.product)}-${timestamp}`;
  const relativeVideoPath = path.join(dateDir, `${baseName}.mp4`);
  const relativeThumbnailPath = path.join(dateDir, `${baseName}.webp`);
  const absoluteVideoPath = path.resolve(config.outputs.videosDir, relativeVideoPath);
  const absoluteThumbnailPath = path.resolve(config.outputs.videosDir, relativeThumbnailPath);

  await fse.ensureDir(path.dirname(absoluteVideoPath));

  const videoContent = await downloadOpenAIVideoContent(current.id, 'video');
  fs.writeFileSync(absoluteVideoPath, Buffer.from(videoContent.arrayBuffer));

  let blobUrl = null;
  let thumbnailBlobUrl = null;
  let thumbnailPublicUrl = null;
  try {
    const thumbnailContent = await downloadOpenAIVideoContent(current.id, 'thumbnail');
    fs.writeFileSync(absoluteThumbnailPath, Buffer.from(thumbnailContent.arrayBuffer));
    thumbnailPublicUrl = resolvePublicUrl(relativeThumbnailPath);
  } catch (error) {
    logger.warn(`[videoGenerator] Could not download thumbnail for ${slot.product}: ${error.message}`);
  }

  if (isBlobUploadEnabled()) {
    const { put } = getBlobSdk();
    const uploadedVideo = await put(
      toBlobPath(relativeVideoPath),
      Buffer.from(videoContent.arrayBuffer),
      {
        access: 'public',
        token: process.env.BLOB_READ_WRITE_TOKEN,
        contentType: 'video/mp4',
      }
    );
    blobUrl = uploadedVideo.url;

    if (fs.existsSync(absoluteThumbnailPath)) {
      const thumbnailBuffer = fs.readFileSync(absoluteThumbnailPath);
      const uploadedThumbnail = await put(
        toBlobPath(relativeThumbnailPath),
        thumbnailBuffer,
        {
          access: 'public',
          token: process.env.BLOB_READ_WRITE_TOKEN,
          contentType: 'image/webp',
        }
      );
      thumbnailBlobUrl = uploadedThumbnail.url;
      thumbnailPublicUrl = uploadedThumbnail.url;
    }
  }

  return {
    provider: 'openai',
    model: config.video.model,
    status: 'completed',
    prompt,
    videoId: current.id,
    localPath: absoluteVideoPath,
    thumbnailLocalPath: fs.existsSync(absoluteThumbnailPath) ? absoluteThumbnailPath : null,
    relativePath: relativeVideoPath,
    thumbnailRelativePath: fs.existsSync(absoluteThumbnailPath) ? relativeThumbnailPath : null,
    blobUrl,
    thumbnailBlobUrl,
    publicUrl: blobUrl || resolvePublicUrl(relativeVideoPath),
    thumbnailPublicUrl,
    seconds: current.seconds || String(config.video.seconds),
    size: current.size || config.video.size,
    generatedAt: new Date().toISOString(),
  };
}

async function generateVideosForSchedule(schedule, products = []) {
  if (!isVideoGenerationEnabled()) {
    return {
      enabled: false,
      skipped: true,
      reason: 'Video generation is disabled',
      videos: [],
    };
  }

  if (config.useMockData || !config.openai.apiKey) {
    return {
      enabled: true,
      skipped: true,
      reason: 'OpenAI video generation requires live API mode',
      videos: [],
    };
  }

  const productByTitle = new Map(products.map(product => [product.title || product.keyword, product]));
  const results = [];
  const tiktokSlots = (schedule.slots || []).filter(slot => slot.platform === 'tiktok');

  await cleanupOldLocalVideos();

  for (let index = 0; index < tiktokSlots.length; index++) {
    const slot = tiktokSlots[index];
    const product = productByTitle.get(slot.product) || products.find(item => item.keyword === slot.product) || null;

    try {
      logger.info(`[videoGenerator] Generating video asset for "${slot.product}" with ${config.video.model}…`);
      const asset = await createVideoForSlot(slot, product, index);
      slot.content.videoAsset = asset;

      results.push({
        product: slot.product,
        platform: slot.platform,
        dueAt: slot.postAt,
        status: 'completed',
        asset,
      });
    } catch (error) {
      logger.error(`[videoGenerator] Failed to generate video for "${slot.product}": ${error.message}`);
      slot.content.videoAsset = {
        provider: 'openai',
        status: 'failed',
        error: error.message,
      };

      results.push({
        product: slot.product,
        platform: slot.platform,
        dueAt: slot.postAt,
        status: 'failed',
        error: error.message,
      });
    }
  }

  return {
    enabled: true,
    skipped: false,
    reason: null,
    videos: results,
  };
}

module.exports = {
  generateVideosForSchedule,
  isVideoGenerationEnabled,
};
