package local.kkwari.trial;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.File;
import java.io.InputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.nio.charset.StandardCharsets;

// Test-only Android app, built and installed inside a disposable emulator.
// No JavascriptInterface, external storage or remote automation port.
public final class Trial extends Activity {
    private final Handler loop = new Handler(Looper.getMainLooper());
    private String last = "";
    private WebView page;
    private String program;
    // A freshly booted image can still replace the foreground Activity while
    // resource paths settle. Keep this wait entirely before the first /room
    // navigation. Once started, even a configuration relaunch is a failure.
    private static final long SETTLE_MS = 5000;
    private boolean navigated;
    private final Runnable openRoom = () -> {
        if (navigated) return;
        navigated = true;
        page.loadUrl(getIntent().getStringExtra("url"));
    };

    private void emit(String line) {
        try {
            Files.write(new File(getFilesDir(), "events.jsonl").toPath(),
                (line + "\n").getBytes(StandardCharsets.UTF_8), StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException error) { throw new IllegalStateException(error); }
    }

    private void step() {
        File marker = new File(getFilesDir(), "phase");
        try {
            if (marker.exists()) {
                String phase = new String(Files.readAllBytes(marker.toPath()), StandardCharsets.UTF_8).trim();
                if (!last.equals(phase) && (phase.equals("resume") || phase.equals("offline") || phase.equals("order"))) {
                    last = phase;
                    page.evaluateJavascript("window.kkwariPhase = '" + phase + "'", null);
                }
            }
        } catch (IOException error) { throw new IllegalStateException(error); }
        loop.postDelayed(this::step, 80);
    }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        String url = getIntent().getStringExtra("url");
        if (url == null || !url.matches("http://127\\.0\\.0\\.1:[0-9]{1,5}/room")) throw new IllegalArgumentException("url");
        try (InputStream stream = getAssets().open("room.js")) {
            java.util.Scanner data = new java.util.Scanner(stream, "UTF-8").useDelimiter("\\A");
            program = data.next();
        } catch (IOException error) { throw new IllegalStateException(error); }
        page = new WebView(this);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                String line = message.message();
                String prefix = "kkwari-check ";
                if (line.startsWith(prefix)) emit(line.substring(prefix.length()));
                else if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR)
                    emit("{\"stage\":\"failed\",\"reason\":" + org.json.JSONObject.quote(line) + "}");
                return true;
            }
        });
        page.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String path) {
                if (url.equals(path)) view.evaluateJavascript(program, null);
            }
        });
        setContentView(page);
        step();
    }
    @Override public void onResume() {
        super.onResume();
        page.onResume();
        emit("{\"stage\":\"active\"}");
        if (!navigated) loop.postDelayed(openRoom, SETTLE_MS);
    }
    @Override public void onPause() {
        loop.removeCallbacks(openRoom);
        page.onPause();
        super.onPause();
    }
    @Override public void onStop() {
        emit("{\"stage\":\"background\"}");
        super.onStop();
    }
    @Override public void onDestroy() {
        loop.removeCallbacksAndMessages(null);
        if (navigated) {
            emit("{\"stage\":\"failed\",\"reason\":\"Activity destroyed after navigation, configuration "
                + getChangingConfigurations() + "\"}");
        }
        page.destroy();
        super.onDestroy();
    }
}
