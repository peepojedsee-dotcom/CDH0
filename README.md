# Heart Duel – ออนไลน์สำหรับ Discord (Activity)
1. `npm install` (จะ build `public/sdk.js` ให้เอง) แล้วรัน
   `DISCORD_CLIENT_ID=xxx DISCORD_CLIENT_SECRET=yyy npm start`
2. ต้องมีโดเมน HTTPS สาธารณะ (Render / Railway / VPS+Nginx) หรือทดสอบด้วย `cloudflared tunnel --url http://localhost:3000`
3. Discord Developer Portal → แอปของคุณ → **Activities** → เปิดใช้ → **URL Mappings**: Prefix `/` ➜ Target `โดเมนของคุณ` (ไม่ต้องใส่ https://)
4. OAuth2: คัดลอก Client ID / Client Secret ใส่ตัวแปรข้างบน (เซิร์ฟเวอร์ใส่ Client ID ลงหน้าเกมให้เอง ไม่ต้องแก้ไฟล์ HTML)
5. ทดสอบ: เปิด Developer Mode ใน Discord → เข้าห้องเสียง → กดจรวด (Activities) → เลือกแอปของคุณ
ห้อง 1 ห้องสูงสุด 4 คน · แชทโลกอยู่ที่ `/wc` · ตรวจสุขภาพ `/healthz`
