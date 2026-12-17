# Heart Duel บน Discord (Activity)

ต้องมี Node.js 20.12 ขึ้นไป

## 1. ตั้งค่าใน https://discord.com/developers/applications
1. New Application → คัดลอก Application ID และ Client Secret (หน้า OAuth2)
2. OAuth2 → Redirects → เพิ่ม `https://127.0.0.1`
3. Activities → Settings → เปิด Enable Activities

## 2. รันเซิร์ฟเวอร์
1. เปลี่ยนชื่อ `.env.example` เป็น `.env` แล้วใส่ ID กับ Secret (ห้ามแชร์ไฟล์นี้)
2. `npm install`
3. `npm start` แล้วเปิด http://localhost:3000 เพื่อเช็กว่าเกมขึ้น

## 3. ต่อเข้า Discord
1. เปิดอีกหน้าต่าง: `cloudflared tunnel --url http://localhost:3000`
2. Activities → URL Mappings: `/` → `xxxx.trycloudflare.com` (ไม่ใส่ https://)
3. เข้าห้องเสียง → กดปุ่ม Activities → เลือกเกมของคุณ

ลิงก์ trycloudflare เปลี่ยนทุกครั้งที่รันใหม่
ถ้าจะเปิดตลอด ให้นำโฟลเดอร์นี้ขึ้นโฮสต์ Node ที่รองรับ WebSocket (เช่น Render หรือ Railway)
ตั้งตัวแปร DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET แล้วเปลี่ยน URL Mapping เป็นโดเมนนั้น

## หมายเหตุ
- ห้องละ 4 คน เริ่มเกมแล้วคนใหม่เข้ากลางเกมไม่ได้
- แชทโลก/เพื่อน ใช้ได้เฉพาะบนหน้า Claude ไม่ทำงานบนเซิร์ฟเวอร์นี้
