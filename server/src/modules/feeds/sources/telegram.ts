import { env } from '../../../config/env';
import { query } from '../../../db/pool';
import { logger } from '../../../utils/logger';
import { saveUpload } from '../../../utils/uploads';
import { publishBatchStatus } from '../../batches/batchStatus';
import { publishReport, queueReport } from '../../reports/reports.service';
import { isFresh, readCursor, requestSignal, saveCursor, type PollContext, type SourceDefinition } from '../crawler';

/**
 * TELEGRAM SOURCE
 *
 * People send their report to the control room's Telegram bot, and can share
 * their exact location (Telegram's attach -> Location). We read messages with
 * long polling (getUpdates with timeout=50): Telegram holds the request open
 * until a message arrives, so new messages come in at once without a public
 * web address or constant polling. The "offset" (last update id + 1) is
 * saved, so a message is never read twice.
 *
 * A location often comes as a separate message. If it arrives after the
 * text, it is added to that sender's last report; if it arrives first, it is
 * kept for 10 minutes and used for their next text.
 *
 * Photos: a photo with a caption becomes a report with the photo attached.
 * A photo without a caption is kept for 10 minutes and attached to the
 * sender's next text. Photos are downloaded with getFile and saved in
 * server/uploads (Telegram allows bots to download files up to 20 MB).
 */

const LONG_POLL_SECONDS = 50;
const LOCATION_MEMORY_MS = 10 * 60 * 1000;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

/** Locations sent before the text, per chat. */
const pendingLocations = new Map<number, { lat: number; lng: number; address: string | null; at: number }>();
/** Photos sent without a caption, per chat. */
const pendingPhotos = new Map<number, { url: string; at: number }>();

/**
 * Downloads the largest version of a photo that is within the size limit and
 * saves it. Returns its /uploads/... address, or null if that fails.
 */
async function downloadPhoto(sizes: any[], signal: AbortSignal): Promise<string | null> {
  const usable = sizes.filter((s) => !s.file_size || s.file_size <= MAX_PHOTO_BYTES);
  const largest = usable.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (!largest) return null;
  try {
    const file = await telegram('getFile', { file_id: largest.file_id }, signal);
    if (!file.file_path) return null;
    const response = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`, {
      signal: requestSignal(signal, 30_000),
    });
    if (!response.ok) return null;
    const extension = String(file.file_path).toLowerCase().endsWith('.png') ? '.png' : '.jpg';
    return await saveUpload(Buffer.from(await response.arrayBuffer()), extension);
  } catch (error) {
    logger.warn(`Telegram photo download failed: ${(error as Error).message}`);
    return null;
  }
}

/** Calls a Bot API method. The token is part of the URL, so it is never logged. */
async function telegram(method: string, body: Record<string, unknown>, signal: AbortSignal, timeoutMs = 15_000): Promise<any> {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: requestSignal(signal, timeoutMs),
  });
  const data: any = await response.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description ?? response.status}`);
  return data.result;
}

/** Replies to the sender. A failed reply is logged but never stops the crawler. */
function reply(chatId: number, text: string, signal: AbortSignal) {
  telegram('sendMessage', { chat_id: chatId, text }, signal).catch((error) =>
    logger.warn(`Telegram reply failed: ${(error as Error).message}`),
  );
}

function senderName(message: any): string {
  if (message.from?.username) return `@${message.from.username}`;
  return message.from?.first_name ?? message.chat?.title ?? 'Telegram user';
}

/** Adds a location to this chat's latest report that has none. Returns the report id, or null. */
async function addLocationToLastReport(chatId: number, lat: number, lng: number, address: string | null) {
  const rows = await query<{ id: number }>(
    `UPDATE reports
        SET location = ST_MakePoint($2, $3)::geography,
            address = COALESCE($4, address),
            processing_status = CASE WHEN processing_status = 'needs_location' THEN 'queued' ELSE processing_status END
      WHERE id = (SELECT id FROM reports
                   WHERE platform = 'telegram' AND external_id LIKE $1 AND location IS NULL
                     AND processing_status IN ('queued', 'needs_location')
                     AND reported_at >= now() - make_interval(mins => $5)
                   ORDER BY reported_at DESC LIMIT 1)
      RETURNING id`,
    [`${chatId}:%`, lng, lat, address, env.CRAWL_MAX_AGE_MINUTES],
  );
  return rows[0]?.id ?? null;
}

async function handleMessage(message: any, context: PollContext) {
  if (!message?.chat) return;
  const chatId: number = message.chat.id;
  const postedAt = new Date(message.date * 1000); // Unix time in seconds
  if (!isFresh(postedAt)) {
    context.tooOld();
    return;
  }

  const text: string | undefined = (message.text ?? message.caption)?.trim();
  const point = message.venue?.location ?? message.location;
  const venueAddress = message.venue ? [message.venue.title, message.venue.address].filter(Boolean).join(', ') : null;

  if (text && /^\/(start|help)\b/.test(text)) {
    reply(
      chatId,
      'This is the Chennai disaster control room. Send a message describing the emergency: what happened, ' +
        'where, and how many people need help. You can also share your location (attach -> Location).',
      context.signal,
    );
    return;
  }

  // A location on its own: add it to the last report, or keep it for the next text.
  if (point && !text) {
    const reportId = await addLocationToLastReport(chatId, point.latitude, point.longitude, venueAddress);
    if (reportId) {
      publishBatchStatus();
      await publishReport(reportId);
      reply(chatId, 'Thank you. Your location was added to your report.', context.signal);
    } else {
      pendingLocations.set(chatId, { lat: point.latitude, lng: point.longitude, address: venueAddress, at: Date.now() });
      reply(chatId, 'Location received. Now send a message describing what happened.', context.signal);
    }
    return;
  }
  // A photo: download it now (its link expires), then use it with this or the next text.
  const photoUrl = Array.isArray(message.photo) ? await downloadPhoto(message.photo, context.signal) : null;
  if (photoUrl && !text) {
    pendingPhotos.set(chatId, { url: photoUrl, at: Date.now() });
    reply(chatId, 'Photo received. Now send a message describing what happened and where.', context.signal);
    return;
  }
  if (!text) return; // stickers, voice notes...

  const pending = pendingLocations.get(chatId);
  const remembered = pending && Date.now() - pending.at <= LOCATION_MEMORY_MS ? pending : null;
  pendingLocations.delete(chatId);
  const location = point
    ? { lat: point.latitude, lng: point.longitude, address: venueAddress }
    : remembered;

  const earlierPhoto = pendingPhotos.get(chatId);
  pendingPhotos.delete(chatId);
  const imageUrl = photoUrl ?? (earlierPhoto && Date.now() - earlierPhoto.at <= LOCATION_MEMORY_MS ? earlierPhoto.url : null);

  const id = await queueReport({
    source: 'social_media',
    platform: 'telegram',
    externalId: `${chatId}:${message.message_id}`,
    text,
    lat: location?.lat ?? null,
    lng: location?.lng ?? null,
    address: location?.address ?? null,
    reporter: senderName(message),
    reportedAt: postedAt,
    imageUrl,
  });
  if (!id) return; // already stored
  context.queued();
  reply(
    chatId,
    location
      ? 'Thank you. Your report has reached the control room.'
      : 'Thank you. Your report has reached the control room. If you can, share your location (attach -> Location) so we can find you.',
    context.signal,
  );
}

export function telegramSource(): SourceDefinition {
  let botNameKnown = false;
  return {
    key: 'telegram',
    label: 'Telegram',
    configured: env.TELEGRAM_BOT_TOKEN.trim().length > 0,
    setupHint: 'Create a bot with @BotFather and add TELEGRAM_BOT_TOKEN to server/.env',
    detail: 'Messages sent to the control room bot',
    intervalMs: 0, // long polling already waits on Telegram's side
    pollOnce: async (context) => {
      if (!botNameKnown) {
        const me = await telegram('getMe', {}, context.signal);
        context.setDetail(`Messages sent to @${me.username}`);
        botNameKnown = true;
      }

      const offset = await readCursor('telegram');
      const updates: any[] = await telegram(
        'getUpdates',
        { offset: offset ? Number(offset) : undefined, timeout: LONG_POLL_SECONDS, allowed_updates: ['message'] },
        context.signal,
        (LONG_POLL_SECONDS + 15) * 1000,
      );
      for (const update of updates) {
        await handleMessage(update.message, context);
        // Saved after each message, so a crash never makes us read it twice.
        await saveCursor('telegram', String(update.update_id + 1));
      }
    },
  };
}
