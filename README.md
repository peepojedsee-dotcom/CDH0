# Heart Duel – ออนไลน์ สำหรับ Discord (Activity)

เกมการ์ดหัวใจ 4 ผู้เล่น เล่นเป็น Discord Activity ได้ มีห้องเล่นออนไลน์ แชทโลก เพื่อน และคำชวน

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `index.html` | หน้าเกมและโค้ด (ราว 13 MB) |
| `data1.js`, `data2.js` | เสียง/ภาพ/วิดีโอของเกม แยกออกมาเพื่อให้ทุกไฟล์ไม่เกิน 25 MB **ต้องอัปโหลดคู่กับ `index.html` เสมอ** |
| `sdk.js` | Discord Embedded App SDK (v2.5.0) แบบรวมไฟล์เดียว เกมโหลดจาก `/sdk.js` |
| `server.js` | เซิร์ฟเวอร์ Node.js: เสิร์ฟหน้าเว็บ, ห้องเล่น `/ws`, แชทโลก `/wc`, เพื่อน/ข้อความส่วนตัว `/db`, แลก token `/api/token`, เช็กสถานะ `/healthz` |
| `package.json` | ใช้แพ็กเกจเดียวคือ `ws` |

## รันในเครื่อง

```
npm install
npm start
```

เปิด http://localhost:3000 เล่นได้เลย (นอก Discord จะใช้ห้องรหัส 6 หลักและแชทโลกได้ ส่วนล็อกอิน Discord ใช้เฉพาะตอนเปิดใน Activity)

## ตั้งค่าบน Discord

1. ไปที่ Discord Developer Portal → สร้างแอป → เปิด **Activities**
2. คัดลอก **Application ID** และ **Client Secret** (OAuth2)
3. ที่ **URL Mappings** ตั้ง Root Mapping `/` ชี้ไปที่โดเมนเซิร์ฟเวอร์ของคุณ (เช่น `heart-duel.onrender.com` ไม่ต้องใส่ `https://`)
4. ตั้งตัวแปรบนเซิร์ฟเวอร์:
   - `DISCORD_CLIENT_ID` = Application ID (เซิร์ฟเวอร์จะใส่ลง `index.html` ให้เอง ไม่ต้องแก้ไฟล์)
   - `DISCORD_CLIENT_SECRET` = Client Secret
   - `DATA_FILE` (ไม่บังคับ) = ที่เก็บข้อมูลเพื่อนและข้อความ ค่าเริ่มต้นคือ `data.json` ข้างไฟล์เซิร์ฟเวอร์

## โฮสต์

ใช้ได้กับโฮสต์ที่รัน Node.js 18 ขึ้นไป เช่น Render, Railway, Fly.io ตั้ง Start Command เป็น `npm start` ระบบจะส่ง `PORT` มาให้เอง
ถ้าโฮสต์ไม่มีดิสก์ถาวร รายชื่อเพื่อนและข้อความส่วนตัวจะหายเมื่อเซิร์ฟเวอร์รีสตาร์ต

## หมายเหตุ

- ฟอนต์ Kanit โหลดจาก Google Fonts ใน Discord ต้องเพิ่ม URL Mapping ให้ `fonts.googleapis.com` และ `fonts.gstatic.com` ไม่งั้นจะใช้ฟอนต์ระบบแทน
- Asriel ขยับขึ้นลงตั้งแต่เปิดฉากจนกว่าจะชนะเลข แล้วเปลี่ยนเป็นท่าเลื่อนแนวทแยงพร้อมเงาสายรุ้ง ท่านี้ขยับแม้เครื่องเปิด "ลดการเคลื่อนไหว" (บล็อก CSS ท้าย `index.html` ลบได้ถ้าไม่ต้องการ)
