# Kitobxon

Inglizcha EPUB, PDF va TXT kitoblarni o‘zbekchada o‘qish uchun ilova. Tarjima Gemini orqali, har kim o‘z API kaliti bilan ishlatadi. Ovoz: Edge’ning o‘zbekcha ovozlari, Azure Speech, Gemini yoki qurilmaning o‘zida ishlaydigan Offline AI (Gapiring). Kitoblar, tarjimalar va kalit faqat brauzerda saqlanadi.

Kompyuterda ochish: `node server.mjs`, keyin http://localhost:4173

Ichidagi kutubxonalar: PDF.js (Apache 2.0), JSZip (MIT), lamejs (LGPL 3.0), gapiring va ONNX Runtime Web (MIT), Literata shrifti (OFL 1.1).

Offline AI ovozi: Gapiring by Gapi (https://gapi.uz), an adaptation of Kyutai Pocket TTS (https://huggingface.co/kyutai/pocket-tts), CC BY 4.0. Model reponing ichida emas, birinchi ishlatishda Hugging Face’dan yuklanadi.
