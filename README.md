# Устод — англисӣ аз Starter то IELTS

Барномаи омӯзиши забони англисӣ барои тоҷикзабонҳо ва ӯзбекзабонҳо:
устоди сахтгир бо зеҳни сунъӣ, ҳамсӯҳбат, Mock IELTS, харитаи 3D-и сатҳҳо, лигаи ҳафтаина бо дӯстон.

| Папка | Чӣ дорад |
|---|---|
| `web/` | Худи барнома (HTML + Three.js), ҳамон файлҳо дар APK ва дар Claude |
| `android/` | Барномаи Android: WebView, овоз ва микрофони телефон, ёдраскунии ҳаррӯза |
| `backend/` | Сервери Supabase: ҷадвалҳо (`schema.sql`) ва функсияи `ustod` |

## Сохтани APK
Ҳар `push` ба шохаи `ustod` APK месозад ва дар **Releases** бо номи `ustod-v2.0.N` мегузорад.

## Калиди зеҳни сунъӣ
Supabase → лоиҳаи `ustod` → Edge Functions → Secrets → `GEMINI_API_KEY` (калиди ройгон аз Google AI Studio).
Агар `ANTHROPIC_API_KEY` гузошта шавад, сервер ба ҷои Gemini Claude-ро истифода мебарад.
