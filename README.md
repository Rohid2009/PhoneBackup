# PhoneBackup 📱☁️

**PhoneBackup** — барномаи Android, ки нақши *флешкаи электронӣ*-ро мебозад: ҳар гуна файлро (акс, видео, мусиқӣ, APK, ҳуҷҷат…) аз телефон ба **Google Drive-и шахсии худатон** бор мекунад, хотираи телефонро озод мекунад ва ҳар вақт файлро бармегардонад.

## Имкониятҳо
- Воридшавӣ бо аккаунти Google (OAuth, Google Sign-In).
- Интихоби як ё якчанд файли дилхоҳ (Storage Access Framework, `*/*`).
- Боргузорӣ ба папкаи `PhoneBackup` дар Google Drive бо **progress bar** (resumable upload, қисм-қисм 2 MB).
- Баъди боргузории муваффақ — пешниҳоди нест кардани файли аслӣ аз телефон (**Ҳа / Не**).
- Рӯйхати файлҳо дар `RecyclerView`: thumbnail барои акс/видео, ном, андоза, сана.
- **Барқарор кардан** (restore) ба телефон: акс → `Pictures/PhoneBackup`, видео → `Movies/PhoneBackup`, мусиқӣ → `Music/PhoneBackup`, дигар → `Download/PhoneBackup`.
- **Нест кардан** аз Drive (бо тасдиқ).
- Нишон додани фазои истифодашуда аз 15 GB-и ройгони Google Drive ва ҳаҷми папкаи барнома.
- «Share» аз ҳар барномаи дигар → «Захира дар Drive».

## Технологияҳо
Kotlin · minSdk 24 · targetSdk 34 · ViewBinding · Material Design 3 · Coroutines + ViewModel/StateFlow · `play-services-auth` · Google Drive API v3 (`google-api-services-drive`) · Glide.

Scope: `https://www.googleapis.com/auth/drive.file` — барнома **танҳо** файлҳоеро мебинад, ки худаш сохтааст; ба дигар файлҳои Drive дастрасӣ надорад.

## Сохтор
```
app/src/main/java/tj/rohid/phonebackup/
├── data/
│   ├── BackupFile.kt        – модели файл ва StorageInfo
│   ├── FileUtils.kt         – ном/андоза/MIME аз Uri, формат
│   ├── MediaSaver.kt        – навиштани файли барқароршуда ба хотираи телефон
│   └── ThumbCache.kt        – thumbnail-ҳои маҳаллӣ
├── drive/
│   └── DriveServiceHelper.kt – ҳамаи даъватҳои Drive API v3
└── ui/
    ├── MainActivity.kt      – Sign-In, интихоби файл, диалогҳо
    ├── MainViewModel.kt     – upload/download/delete бо coroutines
    └── BackupAdapter.kt     – RecyclerView adapter
```

## Google Cloud
| Параметр | Қимат |
|---|---|
| Package name | `tj.rohid.phonebackup` |
| SHA-1 (debug keystore, `app/debug.keystore`) | `E3:9B:6D:3C:14:E3:E6:32:84:E1:BB:D1:B8:9D:B1:08:70:82:E0:29` |
| API | Google Drive API |
| OAuth client | Android |

`app/debug.keystore` дар репозиторий сабт шудааст, то ҳар build (CI ё Android Studio) бо ҳамон SHA-1 имзо шавад ва Google Sign-In кор кунад.

## Build
Ҳар `push` ба `main` → GitHub Actions APK-ро месозад ва дар **Releases** нашр мекунад.

Дастӣ: `./gradlew assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`.

## Насб
1. Аз саҳифаи **Releases** файли `app-debug.apk`-ро боргирӣ кунед.
2. Онро кушоед ва «Насб»-ро пахш кунед (иҷозати «насб аз манбаҳои номаълум»).
3. «Бо Google ворид шавед» → иҷозати Google Drive.
