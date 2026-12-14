# Heart Duel × Discord Activity

เซิร์ฟเวอร์ที่ทำให้เกมรันเป็น **Discord Activity** (เปิดเล่นในห้องเสียงได้เลย) มีล็อกอินด้วยบัญชีดิสคอร์ด ใช้ชื่อ/รูปโปรไฟล์ดิสคอร์ด และเล่นออนไลน์ได้สูงสุด 4 คนต่อห้อง

ตัวเกม (`public/index.html`) **ไม่ต้องแก้อะไร** เซิร์ฟเวอร์ใส่ Client ID ให้เองตอนส่งหน้าเกม

## ไฟล์ในโปรเจกต์

| ไฟล์ | หน้าที่ |
|---|---|
| `server.js` | เสิร์ฟเกม, `POST /api/token` (แลกโค้ดล็อกอิน), `WS /ws` (ห้องเล่นออนไลน์) |
| `public/index.html` | ไฟล์เกมของคุณ |
| `public/discord-sdk.js` | Discord Embedded App SDK (แพ็กไว้แล้ว ไม่ต้องพึ่ง CDN) |
| `.env.example` | แม่แบบการตั้งค่า |

## ตั้งค่าครั้งแรก

1. เข้า https://discord.com/developers/applications แล้วกด **New Application**
2. หน้า **General Information** คัดลอก **Application ID** (คือ Client ID)
3. เมนู **OAuth2**: กด **Reset Secret** เพื่อดู **Client Secret** และเพิ่ม Redirect `https://127.0.0.1` (ช่องนี้ต้องมีอย่างน้อย 1 อัน ค่าอะไรก็ได้)
4. คัดลอก `.env.example` เป็น `.env` แล้วกรอก `DISCORD_CLIENT_ID` กับ `DISCORD_CLIENT_SECRET`
5. เมนู **Activities → Settings**: เปิด **Enable Activities**

## ทดสอบบนเครื่องตัวเอง

```bash
npm install
npm start
```

เปิดอีกหน้าต่างแล้วทำอุโมงค์ออกอินเทอร์เน็ต (ตัวอย่างใช้ cloudflared):

```bash
cloudflared tunnel --url http://localhost:3000
```

จะได้โดเมนแบบ `xxxx.trycloudflare.com` ให้ไปที่ **Activities → URL Mappings** แล้วเพิ่ม 1 แถว:

| Prefix | Target |
|---|---|
| `/` | `xxxx.trycloudflare.com` (ไม่ต้องใส่ `https://`) |

จากนั้นในแอปดิสคอร์ด (เปิด Developer Mode ที่ Settings → Advanced) เข้าห้องเสียง กดไอคอนจรวด 🚀 แล้วเลือกเกมจากแถบ **Developer Shelf**

## ใช้งานจริง (โฮสต์ถาวร)

อัปโหลดโฟลเดอร์นี้ขึ้นบริการที่รองรับ Node.js + WebSocket (เช่น Render, Railway, Fly.io) ตั้ง Environment Variables 2 ตัว (`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`) คำสั่งรันคือ `npm start` แล้วแก้ URL Mapping `/` ให้ชี้โดเมนของบริการนั้น

## ให้เพื่อนเข้าเล่น

ระหว่างที่แอปยังไม่ผ่านการเผยแพร่ คนที่เปิดเกมได้โดยปกติคือเจ้าของแอปและสมาชิกทีมของแอป ให้เพิ่มเพื่อนที่ **Developer Portal → Teams** (ถ้าเพื่อนไม่เห็นเกมในแถบ Activity ให้เช็กตรงนี้ก่อน)

เมื่อเปิดเกมในห้องเสียงเดียวกัน ทุกคนจะอยู่ห้องเดียวกันอัตโนมัติ (ใช้ `instanceId` ของ Activity เป็นรหัสห้อง) ปุ่ม 👥 จะเปิดหน้าต่างชวนเพื่อนของดิสคอร์ด

## ระบบป้องกันที่ทำไว้ในเซิร์ฟเวอร์

- Client Secret อยู่ฝั่งเซิร์ฟเวอร์เท่านั้น ไม่เคยส่งไปที่เบราว์เซอร์
- เฉพาะโฮสต์ (คนแรกในห้อง) เท่านั้นที่สั่งเริ่มเกมได้
- ส่งการเลือกการ์ด/การตัดสินใจแทนที่นั่งของคนอื่นไม่ได้
- ชื่อในแชตใช้ชื่อที่เซิร์ฟเวอร์จำไว้ ปลอมไม่ได้
- ตรวจและกรองข้อมูลผู้เล่น (ชื่อ, รูป, ตัวละคร, สกิน) ก่อนส่งต่อ
- จำกัดความถี่ข้อความและขนาดข้อความ, ส่ง ping ทุก 25 วินาทีกันหลุด

## หมายเหตุ

- ไฟล์เกมมีขนาดราว 15 MB (มีวิดีโอและเสียงฝังอยู่) เซิร์ฟเวอร์บีบอัด gzip ให้แล้ว แต่การเปิดครั้งแรกอาจใช้เวลาสักครู่
- ฟอนต์ Kanit จาก Google Fonts อาจโหลดไม่ได้ในดิสคอร์ด (ดิสคอร์ดบล็อกโดเมนภายนอกที่ไม่ได้ตั้ง mapping) ถ้าเป็นแบบนั้นเกมจะใช้ฟอนต์ของระบบแทน
- ถ้าอยากดู log ฝั่งดิสคอร์ด ให้ใช้ Discord PTB แล้วกด `Ctrl+Shift+I`
- `public/discord-sdk.js` สร้างจาก `@discord/embedded-app-sdk@1` ด้วย esbuild: `export { DiscordSDK } from '@discord/embedded-app-sdk'`
