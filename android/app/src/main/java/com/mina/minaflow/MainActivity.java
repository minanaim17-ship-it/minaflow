package com.mina.minaflow;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Install the SplashScreen BEFORE super.onCreate so it shows the dark
        // themed launch screen (windowSplashScreenBackground = #0B0F19) while
        // the WebView loads the Vercel app. Must be called first.
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);

        super.onCreate(savedInstanceState);

        // Edge-to-edge: let the WebView draw behind status and navigation bars
        // so the MinaFlow dark background fills the full screen.
        EdgeToEdge.enable(this);

        Window window = getWindow();

        // Dark status bar background — white icons on dark (#0B0F19)
        window.setStatusBarColor(Color.parseColor("#0B0F19"));
        window.setNavigationBarColor(Color.parseColor("#0B0F19"));

        // WindowInsetsController: tell Android these are dark backgrounds so it
        // uses light (white) icons in both the status bar and navigation bar.
        WindowInsetsControllerCompat insetsController =
                WindowCompat.getInsetsController(window, window.getDecorView());
        insetsController.setAppearanceLightStatusBars(false);
        insetsController.setAppearanceLightNavigationBars(false);
    }
}
