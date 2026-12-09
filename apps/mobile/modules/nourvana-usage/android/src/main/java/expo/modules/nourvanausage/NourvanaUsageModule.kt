package expo.modules.nourvanausage

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reads device screen time from UsageStatsManager (Settings > Usage access). Screen time is the
 * total time any app was in the foreground, excluding the home-screen launcher, the same idea as
 * Digital Wellbeing. Values are measured by the OS, never typed by the member.
 */
class NourvanaUsageModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context unavailable")

  override fun definition() = ModuleDefinition {
    Name("NourvanaUsage")

    Function("hasUsageAccess") { hasUsageAccess() }

    Function("openUsageAccessSettings") {
      val withPackage = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
        .setData(Uri.parse("package:${context.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(withPackage)
      } catch (e: Exception) {
        // Some OEM builds reject the package URI; open the general list instead.
        context.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }

    /** Foreground milliseconds in [startMs, endMs). Returns -1 when Usage access is not granted. */
    AsyncFunction("getScreenTimeMs") { startMs: Double, endMs: Double ->
      if (!hasUsageAccess()) return@AsyncFunction -1.0
      screenTimeMs(startMs.toLong(), endMs.toLong()).toDouble()
    }
  }

  private fun hasUsageAccess(): Boolean {
    val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    }
    return mode == AppOpsManager.MODE_ALLOWED
  }

  private fun launcherPackages(): Set<String> {
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    return context.packageManager
      .queryIntentActivities(home, PackageManager.MATCH_DEFAULT_ONLY)
      .map { it.activityInfo.packageName }
      .toSet()
  }

  private fun screenTimeMs(start: Long, end: Long): Long {
    val now = System.currentTimeMillis()
    val until = minOf(end, now)
    if (until <= start) return 0
    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    val skip = launcherPackages()
    // Look back a few hours so an app already open at `start` is counted from `start`.
    val events = usm.queryEvents(start - LOOKBACK_MS, until)
    val event = UsageEvents.Event()
    var fgPackage: String? = null
    var fgSince = 0L
    var total = 0L

    fun close(at: Long) {
      val pkg = fgPackage ?: return
      if (pkg !in skip) {
        val from = maxOf(fgSince, start)
        val to = minOf(at, until)
        if (to > from) total += to - from
      }
      fgPackage = null
    }

    while (events.hasNextEvent()) {
      events.getNextEvent(event)
      val t = event.timeStamp
      when (event.eventType) {
        UsageEvents.Event.ACTIVITY_RESUMED -> {
          if (fgPackage != event.packageName) {
            close(t)
            fgPackage = event.packageName
            fgSince = t
          }
        }
        UsageEvents.Event.ACTIVITY_PAUSED, UsageEvents.Event.ACTIVITY_STOPPED -> {
          if (fgPackage == event.packageName) close(t)
        }
        UsageEvents.Event.SCREEN_NON_INTERACTIVE, UsageEvents.Event.DEVICE_SHUTDOWN -> close(t)
      }
    }
    close(until)
    return total
  }

  companion object {
    private const val LOOKBACK_MS = 3L * 60 * 60 * 1000
  }
}
