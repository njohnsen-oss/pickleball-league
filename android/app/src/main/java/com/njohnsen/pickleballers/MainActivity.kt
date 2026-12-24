package com.njohnsen.pickleballers

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.serialization.builtins.serializer

/**
 * Pickleballers for Android (Phase 16): the league site in native tabs, a
 * native Score screen with haptics, the live score as a notification, and a
 * home screen widget.
 */
class MainActivity : ComponentActivity() {
    private val live: LiveViewModel by viewModels()
    private var startTab by mutableStateOf(Tab.STANDINGS)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The app is always dark, so the clock and battery stay light. By itself
        // a phone in light mode made them dark on dark (Phase 28).
        val bars = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
        readIntent(intent)
        // Screenshots and the widget open the app on a tab, or on a practice game.
        if (intent.getBooleanExtra("demo", false)) {
            live.startPractice(intent.getStringExtra("demoFormat") ?: "Doubles", intent.getStringExtra("demoTaps") ?: "")
        }
        lifecycle.addObserver(LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> live.startFollowing()
                Lifecycle.Event.ON_STOP -> live.stopFollowing()
                else -> {}
            }
        })
        setContent {
            PickleballersTheme { App(live, startTab) }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readIntent(intent)
    }

    private fun readIntent(intent: Intent?) {
        startTab = when (intent?.getStringExtra("startTab")) {
            "score" -> Tab.SCORE
            "log" -> Tab.LOG
            "history" -> Tab.HISTORY
            "more" -> Tab.MORE
            else -> startTab
        }
    }
}

enum class Tab(val label: String) { STANDINGS("Standings"), LOG("Log"), SCORE("Score"), HISTORY("History"), MORE("More") }

data class SiteLink(val title: String, val page: String)

@Composable
fun App(live: LiveViewModel, requestedTab: Tab) {
    var tab by rememberSaveable(requestedTab) { mutableStateOf(requestedTab) }
    var subpage by remember { mutableStateOf<SiteLink?>(null) }
    val webViews = remember { mutableMapOf<String, WebView>() }

    Scaffold(
        containerColor = Palette.bg,
        bottomBar = {
            NavigationBar(containerColor = Palette.surface) {
                Tab.entries.forEach { t ->
                    NavigationBarItem(
                        selected = tab == t,
                        onClick = { tab = t; if (t != Tab.MORE) subpage = null },
                        icon = { Icon(t.icon(), contentDescription = null) },
                        label = { Text(t.label) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = Palette.bg,
                            indicatorColor = Palette.lime,
                            unselectedIconColor = Palette.text2,
                            selectedTextColor = Palette.lime,
                            unselectedTextColor = Palette.text2,
                        ),
                    )
                }
            }
        },
    ) { padding ->
        // The space for the clock is taken here once. Without "consume" the pages
        // under More took it a second time, as an empty strip (Phase 28).
        Box(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).background(Palette.bg)) {
            when (tab) {
                Tab.STANDINGS -> SitePage("index.html", live, webViews)
                Tab.LOG -> SitePage("log-game.html", live, webViews)
                Tab.SCORE -> ScoreScreen(live, onStartGame = { subpage = SiteLink("Start a game", "live-game.html"); tab = Tab.MORE })
                Tab.HISTORY -> SitePage("history.html", live, webViews)
                Tab.MORE -> {
                    val page = subpage
                    if (page == null) {
                        MoreScreen(live) { subpage = it }
                    } else {
                        SubPage(page, live, webViews) { subpage = null }
                    }
                }
            }
        }
    }
}

private fun Tab.icon() = when (this) {
    Tab.STANDINGS -> Icons.Filled.Star
    Tab.LOG -> Icons.Filled.AddCircle
    Tab.SCORE -> Icons.Filled.PlayArrow
    Tab.HISTORY -> Icons.Filled.DateRange
    Tab.MORE -> Icons.Filled.Menu
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SubPage(link: SiteLink, live: LiveViewModel, webViews: MutableMap<String, WebView>, onBack: () -> Unit) {
    BackHandler { onBack() }
    Scaffold(
        containerColor = Palette.bg,
        topBar = {
            TopAppBar(
                title = { Text(link.title) },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Palette.bg, titleContentColor = Palette.text, navigationIconContentColor = Palette.text),
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) { SitePage(link.page, live, webViews) }
    }
}

/** The league site (GitHub Pages): every site feature works in the app. */
object Site {
    const val BASE = "https://njohnsen-oss.github.io/pickleball-league/"
    const val ORIGIN = "https://njohnsen-oss.github.io"

    /** The app has its own tab bar, so the site's is hidden. */
    const val APP_SCRIPT = "(function(){var s=document.createElement('style');" +
        "s.textContent='nav.tab-bar{display:none!important}main{padding-bottom:28px!important}';" +
        "(document.head||document.documentElement).appendChild(s);" +
        "document.documentElement.classList.add('in-app');})();"

    fun url(page: String) = BASE + page
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SitePage(page: String, live: LiveViewModel, webViews: MutableMap<String, WebView>) {
    val context = LocalContext.current
    val web = webViews.getOrPut(page) {
        WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.userAgentString = settings.userAgentString + " PickleballersApp/1.0"
            setBackgroundColor(Palette.bg.toArgb())
            val documentStart = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
            if (documentStart) WebViewCompat.addDocumentStartJavaScript(this, Site.APP_SCRIPT, setOf(Site.ORIGIN))
            // Shows the site's own questions ("Delete this game?"). Without it
            // every one of them answered No by itself (Phase 28).
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val url = request.url
                    if (url.toString().startsWith(Site.BASE) || url.scheme == "about" || url.scheme == "data") return false
                    // Anything else (a GitHub link, mail) opens in its own app.
                    try { view.context.startActivity(Intent(Intent.ACTION_VIEW, url)) } catch (e: Exception) {}
                    return true
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                    if (!documentStart) view.evaluateJavascript(Site.APP_SCRIPT, null)
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    if (!documentStart) view.evaluateJavascript(Site.APP_SCRIPT, null)
                    if (url?.startsWith(Site.BASE) != true) return
                    view.evaluateJavascript("localStorage.getItem('pickleballAdminPasscode') || ''") { result ->
                        val code = try { LeagueJson.decodeFromString(String.serializer(), result ?: "\"\"") } catch (e: Exception) { "" }
                        if (code.isNotEmpty()) live.adoptPasscode(code)
                    }
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (!request.isForMainFrame) return
                    val retry = Site.url(page)
                    view.loadDataWithBaseURL(null, offlinePage(retry), "text/html", "utf-8", null)
                }
            }
            loadUrl(Site.url(page))
        }
    }
    BackHandler(enabled = web.canGoBack()) { web.goBack() }
    AndroidView(
        factory = { (web.parent as? ViewGroup)?.removeView(web); web },
        modifier = Modifier.fillMaxSize(),
    )
}

private fun offlinePage(retry: String) = """
    <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>body{background:#0A0A0C;color:#F4F6FA;font:17px sans-serif;text-align:center;padding:30vh 28px 0}
    p{color:#AEB6C6;line-height:1.5}a{display:inline-block;margin-top:18px;padding:12px 22px;border-radius:12px;background:#C8FF2E;color:#0A0A0C;font-weight:700;text-decoration:none}</style>
    </head><body><h2>Can't reach the league</h2><p>Check your connection, then try again. Practice games on the Score tab work offline.</p><a href="$retry">Try again</a></body></html>
""".trimIndent()

/** Open a link outside the app. */
fun openExternal(context: android.content.Context, url: String) {
    try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (e: Exception) {}
}
