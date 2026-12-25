package com.haizhan.lan;

import android.content.res.AssetManager;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Toast;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;
import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * APK 壳（房主模式）：内嵌 server.py 对战服务 + WebView 指向本机服务（?host=1）。
 * 启动时序（覆写 BridgeActivity.load）：
 *   1. 同步创建 Bridge/WebView——必须赶在 Activity 进入 STARTED 之前（Capacitor 7 在
 *      RESUMED 后 registerForActivityResult 会抛 IllegalStateException，首版真机崩溃即此因）
 *   2. 后台解包 assets（filesDir/server.py + filesDir/web/，server.ROOT 按 __file__ 推导即指向 filesDir/web）
 *   3. Chaquopy 起 Python，后台线程跑 boot.main()（server.main() 阻塞常驻）
 *   4. 轮询 127.0.0.1:8080 就绪（≤20s）后重载起始页；超时则报错（页面给出可见反馈）
 * 崩溃日志落在 filesDir/crash.txt，供排查。
 */
public class MainActivity extends BridgeActivity {

    private static final int PORT = 8080;

    /** 与 capacitor.config.json 的 server.url 保持一致（服务就绪后由本类重载进游戏） */
    private static final String START_URL = "http://127.0.0.1:8080/?host=1";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    protected void load() {
        final File filesDir = getFilesDir();
        // Bridge 必须在 STARTED 前创建：先同步建 Bridge/WebView（首载因服务未起会连接失败，
        // 属预期），再后台起服务，就绪后重载起始页。
        loadBridge();
        new Thread(() -> {
            String failure = null;
            try {
                copyAssetTree(getAssets(), "web", new File(filesDir, "web"));
                copyAssetTree(getAssets(), "server/server.py", new File(filesDir, "server.py"));
                if (!Python.isStarted()) {
                    Python.start(new AndroidPlatform(getApplicationContext()));
                }
                Thread serverThread = new Thread(() -> {
                    try {
                        Python.getInstance().getModule("boot")
                              .callAttr("main", filesDir.getAbsolutePath());
                    } catch (Throwable t) {
                        logCrash(filesDir, t);
                    }
                }, "battleship-server");
                serverThread.start();
                if (!waitServerReady(PORT, 20000)) {
                    failure = "服务 20s 未就绪（详见 files/crash.txt）";
                }
            } catch (Exception e) {
                logCrash(filesDir, e);
                failure = e.toString();
            }
            final String fatal = failure;
            runOnUiThread(() -> {
                if (fatal != null) {
                    Toast.makeText(MainActivity.this, "对战服务启动失败：" + fatal, Toast.LENGTH_LONG).show();
                }
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().loadUrl(START_URL);
                }
            });
        }, "battleship-boot").start();
    }

    private void loadBridge() {
        super.load();
    }

    /** 返回键 = 退到后台（服务继续跑，切回即续战；不直接杀进程） */
    @Override
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    private static boolean waitServerReady(int port, long timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress("127.0.0.1", port), 500);
                return true;
            } catch (IOException e) {
                try {
                    Thread.sleep(200);
                } catch (InterruptedException ie) {
                    return false;
                }
            }
        }
        return false;
    }

    /** 递归拷贝 assets 树（web/ 无空目录，叶子即文件） */
    private static void copyAssetTree(AssetManager am, String src, File dst) throws IOException {
        String[] children = am.list(src);
        if (children == null || children.length == 0) {
            File parent = dst.getParentFile();
            if (parent != null) parent.mkdirs();
            try (InputStream in = am.open(src); OutputStream os = new FileOutputStream(dst)) {
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            }
            return;
        }
        if (!dst.exists() && !dst.mkdirs()) throw new IOException("mkdir failed: " + dst);
        for (String c : children) {
            copyAssetTree(am, src + "/" + c, new File(dst, c));
        }
    }

    private static void logCrash(File filesDir, Throwable t) {
        try (PrintWriter pw = new PrintWriter(new FileOutputStream(new File(filesDir, "crash.txt"), true))) {
            pw.println(new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date()));
            t.printStackTrace(pw);
        } catch (IOException ignored) {
        }
    }
}
