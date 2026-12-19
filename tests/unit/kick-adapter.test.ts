import { describe, expect, it } from 'vitest';
import { KickAdapter, kickSlugCandidates } from '@chosview/platform-adapters';
import { fakeFetch, json, noBudget } from './helpers';

const token = () => json({ access_token: 'k-tok', expires_in: 3600, token_type: 'Bearer' });
const channel = (id: number, slug: string, live: boolean, start = '2026-12-18T20:00:00Z') => ({
  broadcaster_user_id: id,
  slug,
  stream_title: 'Title',
  channel_description: 'desc',
  banner_picture: null,
  category: { id: 15, name: 'Just Chatting', thumbnail: '' },
  stream: {
    is_live: live,
    is_mature: false,
    language: 'es',
    start_time: live ? start : '0001-01-01T00:00:00Z',
    thumbnail: null,
    viewer_count: live ? 1234 : 0,
    custom_tags: [],
  },
});

describe('KickAdapter', () => {
  it('uses client credentials at id.kick.com and resolves avatars from /users', async () => {
    const f = fakeFetch([
      [/id\.kick\.com\/oauth\/token/, token],
      [/public\/v1\/channels/, () => json({ data: [channel(7, 'some-user', true)], message: 'OK' })],
      [
        /public\/v1\/users/,
        () =>
          json({
            data: [{ user_id: 7, name: 'Some_User', profile_picture: 'https://files.kick.com/a.png' }],
            message: 'OK',
          }),
      ],
    ]);
    const a = new KickAdapter({ clientId: 'c', clientSecret: 's' }, noBudget, undefined, f.fetch);
    const [p] = await a.getChannelsByLogin(['Some-User']);
    expect(p).toMatchObject({
      platform: 'kick',
      platformChannelId: '7',
      login: 'some-user',
      displayName: 'Some_User',
      avatarUrl: 'https://files.kick.com/a.png',
      verified: null,
      createdAt: null,
    });
    const tokenCall = f.calls[0]!;
    expect(String(tokenCall.init!.body)).toContain('grant_type=client_credentials');
  });

  it('tolerates a failing /users endpoint (avatar is optional)', async () => {
    const f = fakeFetch([
      [/oauth\/token/, token],
      [/public\/v1\/channels/, () => json({ data: [channel(7, 'x', false)] })],
      [/public\/v1\/users/, () => json({ message: 'Forbidden' }, 403)],
    ]);
    const a = new KickAdapter({ clientId: 'c', clientSecret: 's' }, noBudget, undefined, f.fetch);
    const [p] = await a.getChannelsByLogin(['x']);
    expect(p?.avatarUrl).toBeNull();
  });

  it('derives a stream key from start_time and ignores Go zero times', async () => {
    const f = fakeFetch([
      [/oauth\/token/, token],
      [/public\/v1\/channels/, () => json({ data: [channel(1, 'a', true), channel(2, 'b', false)] })],
    ]);
    const a = new KickAdapter({ clientId: 'c', clientSecret: 's' }, noBudget, undefined, f.fetch);
    const r = await a.getLiveStatus(['1', '2']);
    expect(r.value.get('1')).toMatchObject({
      isLive: true,
      viewerCount: 1234,
      streamKey: 'start:2026-12-18T20:00:00Z',
    });
    expect(r.value.has('2')).toBe(false);
  });

  it('treats unknown slugs as not found, not as errors', async () => {
    const f = fakeFetch([
      [/oauth\/token/, token],
      [/public\/v1\/channels/, () => json({ message: 'Not found' }, 404)],
    ]);
    const a = new KickAdapter({ clientId: 'c', clientSecret: 's' }, noBudget, undefined, f.fetch);
    await expect(a.search('nobody-here')).resolves.toEqual([]);
  });

  it('documents unavailable features honestly', () => {
    const a = new KickAdapter({ clientId: 'c', clientSecret: 's' }, noBudget);
    expect(a.capabilities().features.followers!.available).toBe(false);
    expect(a.capabilities().features.history!.available).toBe(false);
  });

  it('builds slug candidates (underscores become hyphens)', () => {
    expect(kickSlugCandidates('Some_User')).toEqual(['some_user', 'some-user']);
    expect(kickSlugCandidates('has space')).toEqual(['has-space']);
  });
});
