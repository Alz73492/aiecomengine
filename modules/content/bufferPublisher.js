/**
 * modules/content/bufferPublisher.js
 *
 * Publishes scheduled content slots to Buffer using Buffer's GraphQL API.
 * The pipeline can keep generating content even when Buffer is not configured;
 * in that case we return a skipped result rather than failing the run.
 */

'use strict';

const axios = require('axios');
const config = require('../../config');
const logger = require('../../utils/logger');

const BUFFER_ENDPOINT = 'https://api.buffer.com';

const SERVICE_ALIASES = {
  instagram: ['instagram', 'instagrambusiness', 'instagrambusinessaccount'],
  tiktok: ['tiktok', 'tiktokbusiness', 'tiktokbusinessaccount'],
};

function isBufferConfigured() {
  return Boolean(config.buffer.apiKey);
}

function createBufferClient() {
  if (!isBufferConfigured()) {
    throw new Error('BUFFER_API_KEY is not set.');
  }

  return axios.create({
    baseURL: BUFFER_ENDPOINT,
    timeout: 30000,
    headers: {
      Authorization: `Bearer ${config.buffer.apiKey}`,
      'Content-Type': 'application/json',
    },
  });
}

async function bufferGraphQLRequest(query, variables = {}) {
  const client = createBufferClient();
  const response = await client.post('', { query, variables });

  if (response.data.errors?.length) {
    const messages = response.data.errors.map(err => err.message).join('; ');
    throw new Error(messages);
  }

  return response.data.data;
}

async function resolveOrganizationId() {
  if (config.buffer.organizationId) {
    return config.buffer.organizationId;
  }

  const query = `
    query GetOrganizations {
      account {
        organizations {
          id
          name
        }
      }
    }
  `;

  const data = await bufferGraphQLRequest(query);
  const organizations = data?.account?.organizations || [];

  if (!organizations.length) {
    throw new Error('No Buffer organizations were found for this API key.');
  }

  return organizations[0].id;
}

async function getChannels(organizationId) {
  const query = `
    query GetChannels($organizationId: OrganizationId!) {
      channels(input: { organizationId: $organizationId }) {
        id
        name
        displayName
        service
        isQueuePaused
      }
    }
  `;

  const data = await bufferGraphQLRequest(query, { organizationId });
  return data?.channels || [];
}

function normalizeService(service) {
  return String(service || '').trim().toLowerCase();
}

function getExplicitChannelId(platform) {
  if (platform === 'instagram') return config.buffer.instagramChannelId;
  if (platform === 'tiktok') return config.buffer.tiktokChannelId;
  return '';
}

function resolveChannelForPlatform(platform, channels) {
  const explicitChannelId = getExplicitChannelId(platform);
  if (explicitChannelId) {
    return channels.find(channel => channel.id === explicitChannelId) || null;
  }

  const allowedServices = SERVICE_ALIASES[platform] || [platform];
  return channels.find(channel => allowedServices.includes(normalizeService(channel.service))) || null;
}

function getSchedulingType(platform) {
  if (platform === 'tiktok') {
    return config.buffer.tiktokSchedulingType;
  }
  if (platform === 'instagram') {
    return config.buffer.instagramSchedulingType;
  }
  return config.buffer.defaultSchedulingType;
}

function isPlatformEnabled(platform) {
  return config.buffer.enabledPlatforms.includes(platform);
}

function buildPostText(slot) {
  if (slot.platform === 'tiktok') {
    const parts = [
      slot.content?.hook,
      slot.content?.body,
      slot.content?.cta,
    ].filter(Boolean);

    return parts.join('\n\n').trim();
  }

  return String(slot.content?.caption || '').trim();
}

function getVideoAssets(slot) {
  const publicUrl = slot.content?.videoAsset?.publicUrl;
  if (!publicUrl) return null;

  return [
    {
      url: publicUrl,
      thumbnailUrl: slot.content?.videoAsset?.thumbnailPublicUrl || undefined,
    },
  ];
}

async function createScheduledPost({ channelId, text, dueAt, schedulingType, slot }) {
  const videoAssets = getVideoAssets(slot);
  const needsVideoAssets = slot.platform === 'tiktok';

  if (needsVideoAssets && !videoAssets) {
    throw new Error('TikTok slot has no public video asset URL. Set VIDEO_PUBLIC_BASE_URL to a public host for generated videos.');
  }

  const mutation = videoAssets
    ? `
      mutation CreatePost(
        $channelId: ChannelId!,
        $text: String!,
        $dueAt: DateTime!,
        $schedulingType: SchedulingType!,
        $videos: [VideoAssetInput!]
      ) {
        createPost(input: {
          channelId: $channelId,
          text: $text,
          dueAt: $dueAt,
          schedulingType: $schedulingType,
          mode: customScheduled,
          aiAssisted: true,
          source: "ai-ecom-engine",
          assets: { videos: $videos }
        }) {
          ... on PostActionSuccess {
            post {
              id
              text
              status
              dueAt
            }
          }
          ... on MutationError {
            message
          }
        }
      }
    `
    : `
      mutation CreatePost(
        $channelId: ChannelId!,
        $text: String!,
        $dueAt: DateTime!,
        $schedulingType: SchedulingType!
      ) {
        createPost(input: {
          channelId: $channelId,
          text: $text,
          dueAt: $dueAt,
          schedulingType: $schedulingType,
          mode: customScheduled,
          aiAssisted: true,
          source: "ai-ecom-engine"
        }) {
          ... on PostActionSuccess {
            post {
              id
              text
              status
              dueAt
            }
          }
          ... on MutationError {
            message
          }
        }
      }
    `;

  const data = await bufferGraphQLRequest(mutation, {
    channelId,
    text,
    dueAt,
    schedulingType,
    videos: videoAssets,
  });

  const result = data?.createPost;
  if (!result) {
    throw new Error('Buffer did not return a post result.');
  }

  if (result.message) {
    throw new Error(result.message);
  }

  return result.post;
}

async function publishScheduleToBuffer(schedule) {
  if (!isBufferConfigured()) {
    return {
      enabled: false,
      skipped: true,
      reason: 'BUFFER_API_KEY is not configured',
      organizationId: null,
      channels: [],
      posts: [],
    };
  }

  const organizationId = await resolveOrganizationId();
  const channels = await getChannels(organizationId);
  const results = [];

  for (const slot of schedule.slots || []) {
    const text = buildPostText(slot);
    const videoAssets = getVideoAssets(slot);

    if (!isPlatformEnabled(slot.platform)) {
      results.push({
        platform: slot.platform,
        product: slot.product,
        dueAt: slot.postAt,
        status: 'skipped',
        reason: `Platform "${slot.platform}" is disabled for Buffer publishing`,
      });
      continue;
    }

    if (slot.platform === 'tiktok' && !videoAssets) {
      results.push({
        platform: slot.platform,
        product: slot.product,
        dueAt: slot.postAt,
        status: 'skipped',
        reason: 'TikTok publishing requires a public video asset URL. Enable video generation and configure VIDEO_PUBLIC_BASE_URL.',
      });
      continue;
    }

    if (!text) {
      results.push({
        platform: slot.platform,
        product: slot.product,
        dueAt: slot.postAt,
        status: 'skipped',
        reason: 'No text content generated for this slot',
      });
      continue;
    }

    const channel = resolveChannelForPlatform(slot.platform, channels);
    if (!channel) {
      results.push({
        platform: slot.platform,
        product: slot.product,
        dueAt: slot.postAt,
        status: 'skipped',
        reason: `No Buffer channel found for platform "${slot.platform}"`,
      });
      continue;
    }

    try {
      const post = await createScheduledPost({
        channelId: channel.id,
        text,
        dueAt: new Date(slot.postAt).toISOString(),
        schedulingType: getSchedulingType(slot.platform),
        slot,
      });

      results.push({
        platform: slot.platform,
        product: slot.product,
        dueAt: slot.postAt,
        status: 'scheduled',
        channelId: channel.id,
        channelName: channel.displayName || channel.name,
        channelService: channel.service,
        schedulingType: getSchedulingType(slot.platform),
        videoAssetUrl: slot.content?.videoAsset?.publicUrl || null,
        bufferPostId: post.id,
        bufferStatus: post.status,
      });
    } catch (error) {
      logger.error(`[bufferPublisher] Failed to schedule ${slot.platform} post for "${slot.product}": ${error.message}`);
      results.push({
        platform: slot.platform,
        product: slot.product,
        dueAt: slot.postAt,
        status: 'failed',
        channelId: channel.id,
        channelName: channel.displayName || channel.name,
        channelService: channel.service,
        error: error.message,
      });
    }
  }

  return {
    enabled: true,
    skipped: false,
    reason: null,
    organizationId,
    channels: channels.map(channel => ({
      id: channel.id,
      name: channel.displayName || channel.name,
      service: channel.service,
      isQueuePaused: channel.isQueuePaused,
    })),
    posts: results,
  };
}

module.exports = {
  isBufferConfigured,
  publishScheduleToBuffer,
};
