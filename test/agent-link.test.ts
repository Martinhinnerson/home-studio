// Reading a person's link for an AI task (#418): which addresses may be asked for, redirects, limits, and what is taken
// from the page. The resolver and the request are stand-ins: nothing here touches the network.
import { describe, expect, test } from 'bun:test';
import { gzipSync } from 'node:zlib';
import { checkUrl, cleanPicture, extractPage, isPublicAddress, LinkFailure, readLink, stripJpeg, USER_AGENT, type LinkOptions, type LinkRequest, type LinkResponse } from '../src/agent/link.ts';
import { createFakeProvider } from '../src/agent/fake.ts';
import { AgentSessions } from '../src/agent/sessions.ts';
import { runTask } from '../src/agent/tasks/run.ts';
import { TASK_LIMITS, type TaskEvent } from '../src/agent/task-protocol.ts';

const segment = (marker: number, body: string) => Buffer.concat([Buffer.from([0xff, marker, 0, body.length + 2]), Buffer.from(body, 'latin1')]);
const SOF = segment(0xc0, '\x08\x00\x10\x00\x20\x01\x01\x11\x00');   // 32 x 16
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, 'Exif\0\0SECRET-GPS'), segment(0xfe, 'SECRET-NOTE'), SOF,
  segment(0xda, '\x01\x01\x00\x00\x3f\x00'), Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9]), Buffer.from('SECRET-TRAILER')]);

const PAGE = `<!doctype html><html><head><title>Ignored title</title>
<meta property="og:title" content="Stol &amp; bord"><meta name="description" content="A chair.">
<meta property="og:image" content="/og.jpg">
<script type="application/ld+json">{"@graph":[{"@type":"BreadcrumbList"},{"@type":"Product","name":"Easy chair","material":"Walnut","color":"Green",
"width":{"@type":"QuantitativeValue","value":75,"unitCode":"CMT"},"depth":"80 cm","image":["/pic.jpg"],
"additionalProperty":[{"@type":"PropertyValue","name":"Seat height","value":41,"unitText":"cm"}]}]}</script>
<script>var secretScript = "90 cm";</script><style>p{width:10px}</style></head>
<body><!-- hidden 12 cm --><p>Buy now</p><table><tr><td>Höjd</td></tr><tr><td>82 cm</td></tr></table><p>Free delivery</p><p>x</p><p>y</p></body></html>`;

interface Route { status?: number; headers?: Record<string, string>; body?: string | Buffer; chunks?: () => AsyncIterable<Uint8Array> }
/** A made-up internet: names to addresses, addresses of pages to answers. */
function net(routes: Record<string, Route>, names: Record<string, string[]> = {}) {
  const asked: LinkRequest[] = [], looked: string[] = [];
  const o: LinkOptions = {
    local: [],
    resolve: async (host) => { looked.push(host); return (names[host] ?? ['93.184.216.34']).map((address) => ({ address, family: address.includes(':') ? 6 as const : 4 as const })); },
    request: async (r): Promise<LinkResponse> => {
      asked.push(r);
      const route = routes[r.url.href] ?? { status: 404 };
      const body = route.chunks?.() ?? (async function* () { yield Buffer.from(route.body ?? ''); })();
      return { status: route.status ?? 200, headers: route.headers ?? {}, body, close: () => {} };
    },
  };
  return { o, asked, looked };
}
const html = (body: string | Buffer, headers: Record<string, string> = {}): Route => ({ headers: { 'content-type': 'text/html; charset=utf-8', ...headers }, body });
const picture: Route = { headers: { 'content-type': 'image/jpeg' }, body: JPEG };
const redirect = (to: string): Route => ({ status: 302, headers: { location: to } });
const read = (url: string, o: LinkOptions, signal = new AbortController().signal) => readLink(url, signal, o);

describe('addresses', () => {
  test('only the public internet', () => {
    for (const a of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700::1111', '2a00:1450:4001::200e']) expect([a, isPublicAddress(a)]).toEqual([a, true]);
    for (const a of ['0.0.0.0', '0.1.2.3', '10.1.2.3', '100.64.0.1', '100.127.255.254', '127.0.0.1', '127.9.9.9', '169.254.169.254', '172.16.0.1', '172.31.255.255',
      '192.0.0.8', '192.0.2.1', '192.88.99.1', '192.168.1.1', '198.18.0.1', '198.19.255.255', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
      '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '::ffff:c0a8:101', '::127.0.0.1', '64:ff9b::808:808', '64:ff9b:1::1', '100::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fec0::1', 'ff02::1',
      '2001::1', '2001:db8::1', '2001:10::1', '2002:7f00:1::', '3fff::1', '4000::1', 'fe80::1%en0', '', 'example.com', '1.2.3', '300.1.1.1']) expect([a, isPublicAddress(a)]).toEqual([a, false]);
    expect(isPublicAddress('172.32.0.1')).toBe(true);
    // this computer's own networks, even where the addresses are public ones
    expect(isPublicAddress('2a00:abc:1:2::99', ['2a00:abc:1:2::5/64'])).toBe(false);
    expect(isPublicAddress('2a00:abc:1:3::99', ['2a00:abc:1:2::5/64', '192.168.1.5/24'])).toBe(true);
  });
  test('the address as written', () => {
    for (const u of ['ftp://a.example/', 'file:///etc/hosts', 'javascript:alert(1)', 'a.example', 'http://user:pw@a.example/', 'http://user@a.example/', 'https://a.example:8443/', 'http://a.example:8123/',
      'http://localhost/', 'http://LOCALHOST./', 'http://ha.local/', 'http://x.internal/', 'http://router.home.arpa/']) expect(() => checkUrl(u)).toThrow(LinkFailure);
    expect(checkUrl('https://a.example:443/x').href).toBe('https://a.example/x');
  });
  test('refused before anything is asked for, in every spelling, and after a lookup', async () => {
    const n = net({}, { 'rebind.example': ['93.184.216.34', '127.0.0.1'], 'lan.example': ['192.168.1.10'] });
    for (const u of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/',
      'http://rebind.example/', 'https://lan.example/']) await expect(read(u, n.o)).rejects.toThrow('not read');
    expect(n.asked).toEqual([]);
  });
});

describe('reading', () => {
  test('page facts, sizes and the picture; the request says nothing about the person', async () => {
    const n = net({ 'https://shop.example/chair': html(PAGE), 'https://shop.example/pic.jpg': picture });
    const p = await read('https://shop.example/chair', n.o);
    expect(p.title).toBe('Stol & bord');
    expect(p.product).toEqual({ name: 'Easy chair', width: '75 CMT', depth: '80 cm', material: 'Walnut', color: 'Green', 'Seat height': '41 cm' });
    expect(p.text).toContain('82 cm');
    expect(p.text).toContain('Höjd');
    for (const no of ['secretScript', 'hidden 12', 'Free delivery\ny']) expect(p.text).not.toContain(no);
    expect(p.picture?.type).toBe('image/jpeg');
    expect(Buffer.from(p.picture!.data, 'base64').toString('latin1')).not.toContain('SECRET');
    expect(n.asked.map((r) => [r.address.address, r.url.href])).toEqual([['93.184.216.34', 'https://shop.example/chair'], ['93.184.216.34', 'https://shop.example/pic.jpg']]);
    expect(Object.keys(n.asked[0]!.headers).sort()).toEqual(['accept', 'accept-encoding', 'user-agent']);
    expect(USER_AGENT).not.toMatch(/studio|bun/i);
  });
  test('every redirect hop is checked anew, at most five', async () => {
    const hops = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`https://a.example/${i}`, redirect(`/${i + 1}`)]));
    const five = net({ ...hops, 'https://a.example/5': html(PAGE) });
    expect((await read('https://a.example/0', five.o)).url).toBe('https://a.example/5');
    await expect(read('https://a.example/0', net(hops).o)).rejects.toThrow('too many');
    for (const to of ['http://127.0.0.1/admin', 'http://inside.example/', 'file:///etc/passwd', 'http://a.example:8123/', 'http://u:p@a.example/']) {
      const n = net({ 'https://a.example/x': redirect(to) }, { 'inside.example': ['10.0.0.1'] });
      await expect(read('https://a.example/x', n.o)).rejects.toBeInstanceOf(LinkFailure);
      expect(n.asked.length).toBe(1);
    }
    // the page's picture goes through the same checks, and failing it leaves the text
    const n = net({ 'https://a.example/x': html(PAGE.replace('["/pic.jpg"]', '"http://10.0.0.1/p.jpg"')) });
    const p = await read('https://a.example/x', n.o);
    expect([p.picture, p.title, p.note]).toEqual([undefined, 'Stol & bord', expect.stringContaining('picture')]);
    expect(n.asked.length).toBe(1);
  });
  test('refusals, types, sizes, packed pages and time', async () => {
    await expect(read('https://a.example/', net({ 'https://a.example/': { status: 403 } }).o)).rejects.toThrow('does not let');
    await expect(read('https://a.example/', net({ 'https://a.example/': { headers: { 'content-type': 'application/pdf' }, body: '%PDF' } }).o)).rejects.toThrow('not a web page');
    await expect(read('https://a.example/', net({ 'https://a.example/': html('<div></div>') }).o)).rejects.toThrow('says nothing');

    let sent = 0;
    const endless: Route = { headers: { 'content-type': 'text/html' }, chunks: async function* () { yield Buffer.from('<title>Big</title>'); for (;;) { sent += 100_000; yield Buffer.alloc(100_000, 'a'); } } };
    expect((await read('https://a.example/', net({ 'https://a.example/': endless }).o)).title).toBe('Big');
    expect(sent).toBeLessThan(TASK_LIMITS.page + 200_000);

    const bomb = html(gzipSync(`<title>Zip</title>${'a'.repeat(20_000_000)}`), { 'content-encoding': 'gzip' });
    expect((await read('https://a.example/', net({ 'https://a.example/': bomb }).o)).title).toBe('Zip');
    await expect(read('https://a.example/', net({ 'https://a.example/': html('x', { 'content-encoding': 'zstd-x' }) }).o)).rejects.toBeInstanceOf(LinkFailure);

    const silent: Route = { headers: { 'content-type': 'text/html' }, chunks: async function* () { await new Promise(() => {}); } };
    await expect(read('https://a.example/', { ...net({ 'https://a.example/': silent }).o, ms: 50 })).rejects.toThrow('too long');
    const stop = new AbortController();
    const going = read('https://a.example/', net({ 'https://a.example/': silent }).o, stop.signal);
    stop.abort();
    await expect(going).rejects.toBeInstanceOf(LinkFailure);
  });
  test('a hostile page costs one pass', () => {
    const start = Date.now();
    for (const s of ['<script'.repeat(200_000), '<div '.repeat(200_000), '<!--'.repeat(200_000), `<meta ${' '.repeat(100_000)}a`.repeat(10), '<a b="'.repeat(100_000)]) extractPage(s);
    expect(Date.now() - start).toBeLessThan(10_000);
    expect(JSON.stringify(extractPage(`<title>t</title>${Array.from({ length: 5000 }, (_, i) => `<p>width ${i} cm</p>`).join('')}`)).length).toBeLessThan(6_600);
  });
});

describe('pictures', () => {
  test('metadata goes; what cannot be cleaned is dropped', () => {
    const clean = stripJpeg(JPEG)!;
    expect(clean.toString('latin1')).not.toContain('SECRET');
    expect([clean[0], clean[1], clean.at(-2), clean.at(-1)]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    const chunk = (type: string, data: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32BE(data.length); h.write(type, 4); return Buffer.concat([h, data, Buffer.alloc(4)]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4); ihdr.writeUInt32BE(4, 4);
    const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('SECRET')), chunk('IDAT', Buffer.from('d')), chunk('IEND', Buffer.alloc(0))]);
    const p = cleanPicture(png)!;
    expect(p.type).toBe('image/png');
    expect(Buffer.from(p.data, 'base64').toString('latin1')).not.toContain('SECRET');
    const riff = (type: string, data: Buffer) => { const h = Buffer.alloc(8); h.write(type); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]); };
    const vp8 = Buffer.alloc(10); vp8.writeUInt16LE(4, 6); vp8.writeUInt16LE(4, 8);
    const body = Buffer.concat([Buffer.from('WEBP'), riff('VP8 ', vp8), riff('EXIF', Buffer.from('SECRET'))]);
    const w = cleanPicture(Buffer.concat([riff('RIFF', body)]))!;
    expect(w.type).toBe('image/webp');
    expect(Buffer.from(w.data, 'base64').toString('latin1')).not.toContain('SECRET');
    for (const b of ['<svg/>', 'GIF89a......', '']) expect(cleanPicture(Buffer.from(b))).toBeNull();
    expect(cleanPicture(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
  });
  test('a link to a picture is the picture', async () => {
    const p = await read('https://a.example/p.jpg', net({ 'https://a.example/p.jpg': picture }).o);
    expect([p.title, p.picture?.type]).toEqual(['', 'image/jpeg']);
  });
});

describe('a task with a link', () => {
  async function run(input: { text: string; link: string }, o: LinkOptions) {
    const provider = createFakeProvider({ delayMs: 0 }), sessions = new AgentSessions({ providers: [provider] });
    const events: TaskEvent[] = [];
    await runTask({ turnMs: 1000, link: o }, provider, { provider: 'fake', kind: 'furniture', input }, await sessions.reserve(), (e) => events.push(e), new AbortController().signal);
    await sessions.close();
    return events;
  }
  const kinds = (ev: TaskEvent[]) => ev.map((e) => (e.type === 'step' ? e.step : e.type));
  test('read, shown, then asked', async () => {
    const ev = await run({ text: '', link: 'https://shop.example/chair' }, net({ 'https://shop.example/chair': html(PAGE), 'https://shop.example/pic.jpg': picture }).o);
    expect(kinds(ev)).toEqual(['reading_link', 'link', 'asking', 'checking', 'result', 'done']);
    expect(ev[1]).toEqual({ type: 'link', title: 'Stol & bord', picture: true });
  });
  test('a link that fails: an error when it is all there is, else said and carried on without', async () => {
    const none = await run({ text: '', link: 'http://127.0.0.1/' }, net({}).o);
    expect(kinds(none)).toEqual(['reading_link', 'error']);
    expect(none[1]).toMatchObject({ code: 'link_failed', message: expect.stringContaining('picture') });
    const some = await run({ text: 'a chair', link: 'https://a.example/' }, net({}).o);
    expect(kinds(some)).toEqual(['reading_link', 'link', 'asking', 'checking', 'result', 'done']);
    expect(some[1]).toMatchObject({ picture: false, note: expect.stringContaining('without the link') });
  });
});
