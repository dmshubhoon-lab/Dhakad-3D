package com.dhakad.three

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.webkit.*
import androidx.webkit.WebViewAssetLoader

/** Hosts the bundled web UI (www/) and provides file picking + GLB saving. No secrets live here. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var pendingChooser: ValueCallback<Array<Uri>>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#17382A")
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()

        web = WebView(this).also { setContentView(it) }
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW // https app origin -> http LAN server
        }
        web.addJavascriptInterface(Bridge(), "Android")
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(r.url)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                v: WebView, cb: ValueCallback<Array<Uri>>, p: WebChromeClient.FileChooserParams
            ): Boolean {
                pendingChooser?.onReceiveValue(null)
                pendingChooser = cb
                return try { startActivityForResult(p.createIntent(), REQ_PICK); true }
                catch (e: Exception) { pendingChooser = null; false }
            }
        }
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(req: Int, res: Int, data: Intent?) {
        if (req == REQ_PICK) {
            pendingChooser?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data))
            pendingChooser = null
        } else super.onActivityResult(req, res, data)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }

    inner class Bridge {
        @JavascriptInterface
        fun saveGlb(base64: String, name: String) {
            val safe = name.replace(Regex("[^A-Za-z0-9._-]"), "_")
            Thread {
                var ok = false; var info = ""
                try {
                    val bytes = Base64.decode(base64, Base64.DEFAULT)
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safe)
                        put(MediaStore.Downloads.MIME_TYPE, "model/gltf-binary")
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: throw IllegalStateException("Downloads में फ़ाइल नहीं बन सकी")
                    contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
                    ok = true; info = safe
                } catch (e: Exception) { info = e.message ?: "unknown error" }
                runOnUiThread {
                    web.evaluateJavascript("window.onGlbSaved(${ok}, ${jsQuote(info)})", null)
                }
            }.start()
        }
    }

    private fun jsQuote(s: String) = org.json.JSONObject.quote(s)
    companion object { private const val REQ_PICK = 1001 }
}
