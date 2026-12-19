import { describe, expect, it } from 'vitest';
import { parseChannelInput } from '@chosview/platform-adapters';

describe('parseChannelInput (search + SSRF defence)', () => {
  it.each([
    ['ibai', { platform: null, login: 'ibai', fromUrl: false }],
    ['@Ibai', { platform: null, login: 'ibai', fromUrl: false }],
    ['https://www.twitch.tv/Ibai', { platform: 'twitch', login: 'ibai', fromUrl: true }],
    ['twitch.tv/ibai/videos', { platform: 'twitch', login: 'ibai', fromUrl: true }],
    ['https://kick.com/westcol?ref=x', { platform: 'kick', login: 'westcol', fromUrl: true }],
    ['kick:some-user', { platform: 'kick', login: 'some-user', fromUrl: false }],
    ['some-user', { platform: 'kick', login: 'some-user', fromUrl: false }],
    ['m.twitch.tv/auronplay', { platform: 'twitch', login: 'auronplay', fromUrl: true }],
  ])('parses %s', (input, expected) => {
    expect(parseChannelInput(input)).toEqual(expected);
  });

  it.each([
    'https://evil.example.com/ibai',
    'https://twitch.tv.evil.com/ibai',
    'http://169.254.169.254/latest/meta-data',
    'https://user:pass@twitch.tv/ibai',
    'https://twitch.tv:8443/ibai',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://www.twitch.tv/directory',
    'https://kick.com/categories',
    'twitch:has-hyphen',
    'a'.repeat(30),
    '<script>',
    '',
  ])('rejects %s', (input) => {
    expect(parseChannelInput(input)).toBeNull();
  });
});
