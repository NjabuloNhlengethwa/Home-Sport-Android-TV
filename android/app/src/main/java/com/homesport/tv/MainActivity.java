package com.homesport.tv;

import android.app.UiModeManager;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {

    private static final int COLOR_DARK = Color.parseColor("#0f0b14");
    private static final int COLOR_LIGHT = Color.parseColor("#f6f2f8");
    private static final int COLOR_PLAYER = Color.BLACK;

    private View contentView;
    private View customView;
    private FrameLayout fullscreenContainer;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private int previousOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    private int previousCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
    private int previousDescendantFocusability = ViewGroup.FOCUS_AFTER_DESCENDANTS;
    private String currentBarMode = "dark";
    private OnBackPressedCallback fullscreenBackCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(HomeSportUIPlugin.class);
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);

        contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(COLOR_DARK);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                if (customView != null) {
                    view.setPadding(0, 0, 0, 0);
                } else {
                    Insets insets = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars()
                            | WindowInsetsCompat.Type.displayCutout()
                            | WindowInsetsCompat.Type.ime()
                    );
                    view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                }
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        applySystemBarTheme(currentBarMode);

        // Registered after super.onCreate so it runs before Capacitor's AppPlugin back handler
        fullscreenBackCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                exitFullscreen();
            }
        };
        getOnBackPressedDispatcher().addCallback(this, fullscreenBackCallback);

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                @Override
                public void onShowCustomView(View view, CustomViewCallback callback) {
                    enterFullscreen(view, callback);
                }

                @Override
                public void onHideCustomView() {
                    exitFullscreen();
                }
            });
        }
    }

    public boolean isTvDevice() {
        UiModeManager uiModeManager = (UiModeManager) getSystemService(UI_MODE_SERVICE);
        return uiModeManager != null
            && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    }

    public void applySystemBarTheme(String mode) {
        currentBarMode = mode != null ? mode : "dark";
        boolean isLight = "light".equals(currentBarMode);
        int bgColor = isLight ? COLOR_LIGHT : ("player".equals(currentBarMode) ? COLOR_PLAYER : COLOR_DARK);

        if (contentView != null) {
            contentView.setBackgroundColor(bgColor);
        }

        Window window = getWindow();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(isLight && customView == null);
            controller.setAppearanceLightNavigationBars(isLight && customView == null);
        }
    }

    private void enterFullscreen(View view, WebChromeClient.CustomViewCallback callback) {
        if (customView != null) {
            if (callback != null) {
                callback.onCustomViewHidden();
            }
            return;
        }

        customView = view;
        customViewCallback = callback;
        previousOrientation = getRequestedOrientation();

        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams params = window.getAttributes();
            previousCutoutMode = params.layoutInDisplayCutoutMode;
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(params);
        }

        fullscreenContainer = new FrameLayout(this);
        fullscreenContainer.setBackgroundColor(Color.BLACK);
        fullscreenContainer.addView(
            view,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );

        ViewGroup decorView = (ViewGroup) window.getDecorView();
        decorView.addView(
            fullscreenContainer,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );

        // Keep WebView visible so WebView/Chromium keeps rendering video on TV,
        // but block D-pad focus from escaping behind the fullscreen overlay.
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            previousDescendantFocusability = webView.getDescendantFocusability();
            webView.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        }
        fullscreenContainer.setFocusable(true);
        fullscreenContainer.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        fullscreenContainer.requestFocus();

        if (contentView != null) {
            contentView.setPadding(0, 0, 0, 0);
        }

        setSystemBarsVisible(false);

        if (!isTvDevice()) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        }

        if (fullscreenBackCallback != null) {
            fullscreenBackCallback.setEnabled(true);
        }
    }

    private void exitFullscreen() {
        if (customView == null) {
            return;
        }

        WebChromeClient.CustomViewCallback callback = customViewCallback;
        customViewCallback = null;
        customView = null;

        Window window = getWindow();
        if (fullscreenContainer != null) {
            ViewGroup parent = (ViewGroup) fullscreenContainer.getParent();
            if (parent != null) {
                parent.removeView(fullscreenContainer);
            }
            fullscreenContainer.removeAllViews();
            fullscreenContainer = null;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams params = window.getAttributes();
            params.layoutInDisplayCutoutMode = previousCutoutMode;
            window.setAttributes(params);
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setDescendantFocusability(previousDescendantFocusability);
            webView.requestFocus();
        }

        setSystemBarsVisible(true);
        applySystemBarTheme(currentBarMode);
        setRequestedOrientation(previousOrientation);

        if (fullscreenBackCallback != null) {
            fullscreenBackCallback.setEnabled(false);
        }

        if (contentView != null) {
            ViewCompat.requestApplyInsets(contentView);
        }

        if (callback != null) {
            callback.onCustomViewHidden();
        }
    }

    private void setSystemBarsVisible(boolean visible) {
        Window window = getWindow();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller == null) {
            return;
        }
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (visible) {
            controller.show(WindowInsetsCompat.Type.systemBars());
        } else {
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && customView != null) {
            setSystemBarsVisible(false);
        }
    }

    @Override
    public void onDestroy() {
        if (customView != null) {
            exitFullscreen();
        }
        super.onDestroy();
    }
}
