package com.cruelwinter.restorationroom;

import android.os.Bundle;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

// The game is a web page shown full screen. This adds the two things a page cannot do alone: it hears
// when the app is put away or brought back (so the music stops and starts with it), and it gives the
// phone's Back button to the page's own history, putting the app away once there is nowhere to go back to.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null && bridge.getWebView().canGoBack()) bridge.getWebView().goBack();
                else moveTaskToBack(true);
            }
        });
    }

    @Override
    public void onPause() {
        super.onPause();
        if (bridge != null) bridge.triggerWindowJSEvent("apppause");
    }

    @Override
    public void onResume() {
        super.onResume();
        if (bridge != null) bridge.triggerWindowJSEvent("appresume");
    }
}
