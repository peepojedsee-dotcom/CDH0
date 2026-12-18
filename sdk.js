/* Minimal Discord Embedded App SDK (ES module) – พูดกับ Discord ผ่าน postMessage
   ครอบคลุมเฉพาะสิ่งที่ index.html ใช้:
     new DiscordSDK(clientId) · sdk.ready() · sdk.instanceId
     sdk.commands.authorize / authenticate / openInviteDialog
   ถ้าอยากใช้ตัวเต็มของ Discord: บันเดิล @discord/embedded-app-sdk เป็นไฟล์เดียว
   (format esm) แล้วเอามาทับไฟล์นี้ได้เลย */
const HANDSHAKE = 0, FRAME = 1, CLOSE = 2;

export class DiscordSDK {
  constructor(clientId) {
    const q = new URLSearchParams(window.location.search);
    this.clientId = clientId;
    this.instanceId = q.get('instance_id');
    this.frameId = q.get('frame_id');
    this.platform = q.get('platform');
    this.guildId = q.get('guild_id');
    this.channelId = q.get('channel_id');
    if (!this.frameId) throw new Error('frame_id query param is not defined');

    this.source = window.parent.opener || window.parent;
    this.origin = document.referrer || '*';
    this.pending = new Map();
    this.isReady = false;
    this.readyP = new Promise((ok, no) => { this._ok = ok; this._no = no; });
    this.readyP.catch(() => {});
    window.addEventListener('message', e => this._msg(e));

    this.commands = {
      authorize: args => this._cmd('AUTHORIZE', args),
      authenticate: args => this._cmd('AUTHENTICATE', args),
      openInviteDialog: () => this._cmd('OPEN_INVITE_DIALOG', {})
    };

    this._post(HANDSHAKE, { v: 1, encoding: 'json', client_id: clientId, frame_id: this.frameId });
  }

  ready() { return this.readyP; }

  close(code, message) { this._post(CLOSE, { code, message }); }

  _post(op, data) { this.source.postMessage([op, data], this.origin); }

  _cmd(cmd, args) {
    return new Promise((ok, no) => {
      const nonce = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
      this.pending.set(nonce, { ok, no });
      this._post(FRAME, { cmd, args, nonce });
    });
  }

  _msg(e) {
    if (e.source !== this.source || !Array.isArray(e.data)) return;
    const [op, data] = e.data;
    if (op === CLOSE) {
      const err = new Error((data && data.message) || 'Discord closed the connection');
      err.code = data && data.code;
      this._no(err);
      for (const p of this.pending.values()) p.no(err);
      this.pending.clear();
      return;
    }
    if (op !== FRAME || !data) return;
    if (data.cmd === 'DISPATCH') {
      if (data.evt === 'READY') { this.isReady = true; this._ok(); }
      return;
    }
    const p = this.pending.get(data.nonce);
    if (!p) return;
    this.pending.delete(data.nonce);
    if (data.evt === 'ERROR') {
      const err = new Error((data.data && data.data.message) || 'RPC error');
      err.code = data.data && data.data.code;
      p.no(err);
    } else p.ok(data.data);
  }
}

export default DiscordSDK;
