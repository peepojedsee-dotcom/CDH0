# Heart Duel – ออนไลน์สำหรับ Discord

## ไฟล์
อัปทุกไฟล์ไว้ชั้นนอกสุดของ repo: `index.html`, `data*.js`, `server.js`, `sdk.js`, `package.json`, `README.md`

## ติดตั้ง (เช่น Render / Railway)
- Build: `npm install`
- Start: `npm start`
- ตัวแปร: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` (ห้ามใส่ Secret ลงในไฟล์)

## Discord Developer Portal
1. OAuth2 → เพิ่ม Redirect `https://127.0.0.1`
2. Activities → URL Mappings: `/` → โดเมนของเซิร์ฟเวอร์ (ไม่ต้องมี https://)
3. Activities → Settings → เปิด Enable Activities

## ข้อมูลผู้เล่น
เพื่อนและแชทเก็บใน `db.json` บนเซิร์ฟเวอร์ ถ้าโฮสต์ล้างดิสก์ตอนรีสตาร์ต ข้อมูลจะหาย
