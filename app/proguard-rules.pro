# Keep Android entry points and manifest components
-keep public class com.jokjebi.calendarbudget.MainActivity
-keep public class com.jokjebi.calendarbudget.BankNotificationListenerService
-keep public class com.jokjebi.calendarbudget.ReminderReceiver
-keep public class com.jokjebi.calendarbudget.DetectedEntryActionReceiver
-keep public class com.jokjebi.calendarbudget.BudgetWidgetProvider

# Keep all WebView @JavascriptInterface bridge classes and methods
-keepattributes *Annotation*
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep public class com.jokjebi.calendarbudget.MainActivity$Bridge {
    *;
}
