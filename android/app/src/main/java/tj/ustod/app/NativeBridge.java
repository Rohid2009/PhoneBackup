package tj.ustod.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Locale;

/** window.UstodNative: speech out (TextToSpeech), speech in (SpeechRecognizer) and the daily reminder. */
public class NativeBridge implements TextToSpeech.OnInitListener {
    static final int REQ_MIC = 41;
    static final int REQ_NOTIFY = 42;

    private final Activity act;
    private final WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private String pendingId, pendingJson;
    private float pendingRate = 1f;
    private SpeechRecognizer recognizer;
    private String pendingLang;
    private boolean ready = false;

    NativeBridge(Activity a, WebView w) {
        act = a;
        web = w;
        tts = new TextToSpeech(a.getApplicationContext(), this);
    }

    // ---------- speech out ----------
    @Override
    public void onInit(int status) {
        ui.post(() -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (!ttsReady) {
                if (pendingId != null) emitTts(pendingId, "idle", "unavailable");
                pendingId = null;
                return;
            }
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String uid) {
                    if (uid.contains("#first")) emitTts(idOf(uid), "speaking", null);
                }

                @Override
                public void onDone(String uid) {
                    if (uid.contains("#last")) emitTts(idOf(uid), "idle", "completed");
                }

                @Override
                public void onError(String uid) {
                    emitTts(idOf(uid), "idle", "error");
                }

                @Override
                public void onStop(String uid, boolean interrupted) {
                    emitTts(idOf(uid), "idle", "replaced");
                }
            });
            if (pendingId != null) {
                String i = pendingId, j = pendingJson;
                float r = pendingRate;
                pendingId = null;
                doSpeak(i, j, r);
            }
        });
    }

    private static String idOf(String uid) {
        int k = uid.indexOf('#');
        return k < 0 ? uid : uid.substring(0, k);
    }

    @JavascriptInterface
    public void speak(String id, String linesJson, float rate) {
        ui.post(() -> {
            if (!ttsReady) {
                pendingId = id;
                pendingJson = linesJson;
                pendingRate = rate;
                return;
            }
            doSpeak(id, linesJson, rate);
        });
    }

    private void doSpeak(String id, String json, float rate) {
        try {
            JSONArray arr = new JSONArray(json);
            ArrayList<String> texts = new ArrayList<>();
            ArrayList<Locale> locs = new ArrayList<>();
            ArrayList<Float> pitches = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject l = arr.getJSONObject(i);
                String text = l.optString("text", "");
                if (text.isEmpty()) continue;
                Locale loc = pickLocale(l.optString("lang", "en-US"));
                if (loc == null) continue;
                texts.add(text);
                locs.add(loc);
                pitches.add((float) l.optDouble("pitch", 1.0));
            }
            if (texts.isEmpty()) {
                emitTts(id, "idle", "no_lang");
                return;
            }
            float r = Math.max(0.5f, Math.min(2f, rate));
            int n = texts.size();
            for (int i = 0; i < n; i++) {
                tts.setLanguage(locs.get(i));
                tts.setPitch(pitches.get(i));
                tts.setSpeechRate(r);
                String uid = id + "#" + i + (i == 0 ? "#first" : "") + (i == n - 1 ? "#last" : "");
                tts.speak(texts.get(i), i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, uid);
            }
        } catch (Exception e) {
            emitTts(id, "idle", "error");
        }
    }

    /** Uzbek falls back to Turkish, then Russian; Tajik falls back to Russian, when the phone has no voice for them. */
    private Locale pickLocale(String tag) {
        String lang = tag.length() >= 2 ? tag.substring(0, 2).toLowerCase(Locale.ROOT) : "en";
        String[] chain;
        if (lang.equals("uz")) chain = new String[]{"uz-UZ", "uz", "tr-TR", "ru-RU"};
        else if (lang.equals("tg")) chain = new String[]{"tg-TJ", "tg", "ru-RU"};
        else if (lang.equals("en")) chain = new String[]{"en-US", "en-GB", "en"};
        else chain = new String[]{tag};
        for (String c : chain) {
            Locale l = Locale.forLanguageTag(c);
            if (tts.isLanguageAvailable(l) >= TextToSpeech.LANG_AVAILABLE) return l;
        }
        return null;
    }

    /** True when the phone has a voice for this language ("tg", "uz", "tr", "ru", "en"). */
    @JavascriptInterface
    public boolean hasVoice(String lang) {
        TextToSpeech t = tts;
        if (t == null || !ttsReady) return lang.equals("en");
        try {
            return t.isLanguageAvailable(Locale.forLanguageTag(lang)) >= TextToSpeech.LANG_AVAILABLE;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public void setBars(String top, String bottom, boolean topLight, boolean bottomLight) {
        ui.post(() -> {
            try {
                if (act instanceof MainActivity) {
                    ((MainActivity) act).setBars(Color.parseColor(top), Color.parseColor(bottom), topLight, bottomLight);
                }
            } catch (Exception ignored) {
            }
        });
    }

    @JavascriptInterface
    public void stopSpeaking() {
        ui.post(() -> {
            if (tts != null) tts.stop();
        });
    }

    // ---------- speech in ----------
    @JavascriptInterface
    public void startListening(String lang) {
        ui.post(() -> {
            if (!SpeechRecognizer.isRecognitionAvailable(act)) {
                emitStt("error", "code", "unavailable");
                return;
            }
            if (act.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                pendingLang = lang;
                act.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                return;
            }
            listen(lang);
        });
    }

    private void listen(String lang) {
        if (tts != null) tts.stop();
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(act);
            recognizer.setRecognitionListener(listener);
        } else {
            recognizer.cancel();
        }
        Intent it = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        it.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        it.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        it.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
        it.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        it.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        it.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, act.getPackageName());
        it.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L);
        it.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
        ready = false;
        recognizer.startListening(it);
    }

    private static String first(Bundle b) {
        ArrayList<String> r = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return r == null || r.isEmpty() || r.get(0) == null ? "" : r.get(0);
    }

    private final RecognitionListener listener = new RecognitionListener() {
        @Override
        public void onReadyForSpeech(Bundle params) {
            ready = true;
            emitStt("state", "state", "listening");
        }

        @Override
        public void onBeginningOfSpeech() {
        }

        @Override
        public void onRmsChanged(float rmsdB) {
        }

        @Override
        public void onBufferReceived(byte[] buffer) {
        }

        @Override
        public void onEndOfSpeech() {
        }

        @Override
        public void onError(int error) {
            String code;
            if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) code = "not_granted";
            else if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) code = "no_speech";
            else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) code = "network";
            else code = "error";
            if (ready) emitStt("state", "state", "idle", "reason", code);
            else emitStt("error", "code", code);
            ready = false;
        }

        @Override
        public void onResults(Bundle results) {
            String t = first(results);
            if (!t.isEmpty()) emitStt("final", "text", t);
            emitStt("state", "state", "idle", "reason", "stopped");
            ready = false;
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
            String t = first(partialResults);
            if (!t.isEmpty()) emitStt("partial", "text", t);
        }

        @Override
        public void onEvent(int eventType, Bundle params) {
        }
    };

    @JavascriptInterface
    public void stopListening() {
        ui.post(() -> {
            if (recognizer != null) recognizer.stopListening();
        });
    }

    // ---------- daily reminder ----------
    @JavascriptInterface
    public void setReminder(int hour, int minute, String title, String text) {
        ui.post(() -> {
            Reminders.save(act, true, hour, minute, title, text);
            Reminders.schedule(act);
            if (Build.VERSION.SDK_INT >= 33 && act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                act.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
            }
        });
    }

    @JavascriptInterface
    public void cancelReminder() {
        ui.post(() -> {
            Reminders.save(act, false, 0, 0, null, null);
            Reminders.cancel(act);
        });
    }

    @JavascriptInterface
    public String info() {
        return "{\"platform\":\"android\",\"sdk\":" + Build.VERSION.SDK_INT + "}";
    }

    // ---------- the app updates its own pages ----------
    @JavascriptInterface
    public void booted() {
        ((MainActivity) act).booted();
    }

    @JavascriptInterface
    public void applyUpdate() {
        ((MainActivity) act).applyUpdate();
    }

    void emitUpdate(String v) {
        try {
            emit("update", new JSONObject().put("v", v));
        } catch (Exception ignored) {
        }
    }

    // ---------- lifecycle ----------
    void onPermission(int code, boolean granted) {
        if (code == REQ_MIC) {
            String l = pendingLang;
            pendingLang = null;
            if (granted && l != null) listen(l);
            else emitStt("error", "code", "not_granted");
        }
    }

    void pause() {
        if (tts != null) tts.stop();
        if (recognizer != null) recognizer.cancel();
    }

    void shutdown() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
        }
        if (recognizer != null) {
            recognizer.destroy();
            recognizer = null;
        }
    }

    // ---------- events back to the page ----------
    private void emitTts(String id, String state, String reason) {
        try {
            JSONObject o = new JSONObject();
            o.put("id", id);
            o.put("state", state);
            if (reason != null) o.put("reason", reason);
            emit("tts", o);
        } catch (Exception ignored) {
        }
    }

    private void emitStt(String type, String... kv) {
        try {
            JSONObject o = new JSONObject();
            o.put("type", type);
            for (int i = 0; i + 1 < kv.length; i += 2) o.put(kv[i], kv[i + 1]);
            emit("stt", o);
        } catch (Exception ignored) {
        }
    }

    private void emit(String type, JSONObject o) {
        final String js = "window.__ustodNative&&window.__ustodNative('" + type + "'," + o.toString() + ")";
        ui.post(() -> {
            if (web != null) web.evaluateJavascript(js, null);
        });
    }
}
