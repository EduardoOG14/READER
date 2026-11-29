package com.antigravity.reader;

import android.app.Dialog;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "WebViewChallenge")
public class WebViewChallengePlugin extends Plugin {

    private Dialog activeDialog = null;

    @PluginMethod
    public void open(PluginCall call) {
        String targetUrl = call.getString("url");
        String title = call.getString("title", "Verificación de Seguridad");

        if (targetUrl == null || targetUrl.trim().isEmpty()) {
            call.reject("URL requerida para la ventana de verificación.");
            return;
        }

        if (getActivity() == null) {
            call.reject("Actividad no disponible.");
            return;
        }

        getActivity().runOnUiThread(() -> {
            if (activeDialog != null && activeDialog.isShowing()) {
                activeDialog.dismiss();
            }

            final Dialog dialog = new Dialog(getActivity(), android.R.style.Theme_Black_NoTitleBar_Fullscreen);
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
            activeDialog = dialog;

            if (dialog.getWindow() != null) {
                dialog.getWindow().setLayout(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
                dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                dialog.getWindow().setStatusBarColor(Color.parseColor("#18191c"));
            }

            LinearLayout root = new LinearLayout(getActivity());
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(Color.parseColor("#18191c"));

            // Header bar
            LinearLayout header = new LinearLayout(getActivity());
            header.setOrientation(LinearLayout.HORIZONTAL);
            header.setGravity(Gravity.CENTER_VERTICAL);
            int padH = dp(12);
            int padV = dp(10);
            header.setPadding(padH, padV, padH, padV);
            header.setBackgroundColor(Color.parseColor("#1f2126"));

            LinearLayout titleBox = new LinearLayout(getActivity());
            titleBox.setOrientation(LinearLayout.VERTICAL);
            LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f
            );
            titleBox.setLayoutParams(titleParams);

            TextView titleView = new TextView(getActivity());
            titleView.setText(title);
            titleView.setTextColor(Color.WHITE);
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            titleView.setTypeface(null, android.graphics.Typeface.BOLD);

            TextView subtitleView = new TextView(getActivity());
            subtitleView.setText("Completa la verificación y pulsa Continuar");
            subtitleView.setTextColor(Color.parseColor("#a1a1aa"));
            subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);

            titleBox.addView(titleView);
            titleBox.addView(subtitleView);

            Button cancelBtn = new Button(getActivity());
            cancelBtn.setText("Cancelar");
            cancelBtn.setAllCaps(false);
            cancelBtn.setTextColor(Color.parseColor("#f4f4f5"));
            cancelBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            GradientDrawable cancelBg = new GradientDrawable();
            cancelBg.setColor(Color.parseColor("#3f3f46"));
            cancelBg.setCornerRadius(dp(8));
            cancelBtn.setBackground(cancelBg);
            LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)
            );
            cancelParams.setMargins(dp(6), 0, dp(6), 0);
            cancelBtn.setLayoutParams(cancelParams);
            cancelBtn.setPadding(dp(10), 0, dp(10), 0);

            Button doneBtn = new Button(getActivity());
            doneBtn.setText("Continuar");
            doneBtn.setAllCaps(false);
            doneBtn.setTextColor(Color.WHITE);
            doneBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            doneBtn.setTypeface(null, android.graphics.Typeface.BOLD);
            GradientDrawable doneBg = new GradientDrawable();
            doneBg.setColor(Color.parseColor("#10b981"));
            doneBg.setCornerRadius(dp(8));
            doneBtn.setBackground(doneBg);
            LinearLayout.LayoutParams doneParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)
            );
            doneBtn.setLayoutParams(doneParams);
            doneBtn.setPadding(dp(12), 0, dp(12), 0);

            header.addView(titleBox);
            header.addView(cancelBtn);
            header.addView(doneBtn);

            ProgressBar progressBar = new ProgressBar(
                getActivity(), null, android.R.attr.progressBarStyleHorizontal
            );
            progressBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(3)
            ));
            progressBar.setMax(100);
            progressBar.setVisibility(View.VISIBLE);

            WebView webView = new WebView(getActivity());
            webView.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1.0f
            ));

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cookieManager.setAcceptThirdPartyCookies(webView, true);
            }

            WebSettings ws = webView.getSettings();
            ws.setJavaScriptEnabled(true);
            ws.setDomStorageEnabled(true);
            ws.setUseWideViewPort(true);
            ws.setLoadWithOverviewMode(true);
            ws.setBuiltInZoomControls(true);
            ws.setDisplayZoomControls(false);

            final boolean[] settled = {false};

            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onProgressChanged(WebView view, int newProgress) {
                    progressBar.setProgress(newProgress);
                    progressBar.setVisibility(newProgress < 100 ? View.VISIBLE : View.GONE);
                }
            });

            webView.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageStarted(WebView view, String url, Bitmap favicon) {
                    subtitleView.setText(url != null ? url : targetUrl);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    String currentCookies = cookieManager.getCookie(url != null ? url : targetUrl);
                    String pageTitle = view.getTitle();
                    if (currentCookies != null && currentCookies.contains("cf_clearance")) {
                        subtitleView.setText("Verificación lista • Pulsa Continuar");
                        subtitleView.setTextColor(Color.parseColor("#34d399"));
                    } else if (pageTitle != null && !pageTitle.toLowerCase().contains("just a moment")) {
                        subtitleView.setText(pageTitle);
                    }
                }
            });

            cancelBtn.setOnClickListener(v -> {
                if (settled[0]) return;
                settled[0] = true;
                dialog.dismiss();
                webView.destroy();
                JSObject ret = new JSObject();
                ret.put("completed", false);
                call.resolve(ret);
            });

            doneBtn.setOnClickListener(v -> {
                if (settled[0]) return;
                settled[0] = true;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    cookieManager.flush();
                }
                String currentUrl = webView.getUrl() != null ? webView.getUrl() : targetUrl;
                String cookies = cookieManager.getCookie(currentUrl);
                if (cookies == null || cookies.isEmpty()) {
                    cookies = cookieManager.getCookie(targetUrl);
                }
                String ua = ws.getUserAgentString();
                dialog.dismiss();
                webView.destroy();

                JSObject ret = new JSObject();
                ret.put("completed", true);
                ret.put("cookies", cookies != null ? cookies : "");
                ret.put("userAgent", ua != null ? ua : "");
                call.resolve(ret);
            });

            dialog.setOnCancelListener(d -> {
                if (settled[0]) return;
                settled[0] = true;
                webView.destroy();
                JSObject ret = new JSObject();
                ret.put("completed", false);
                call.resolve(ret);
            });

            root.addView(header);
            root.addView(progressBar);
            root.addView(webView);
            dialog.setContentView(root);
            dialog.show();

            webView.loadUrl(targetUrl);
        });
    }

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getContext().getResources().getDisplayMetrics()
            )
        );
    }
}
