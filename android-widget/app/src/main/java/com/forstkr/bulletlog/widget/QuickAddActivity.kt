package com.forstkr.bulletlog.widget

import android.app.DatePickerDialog
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import com.forstkr.bulletlog.widget.data.BulletlogFirebase
import com.forstkr.bulletlog.widget.data.BulletlogRepository
import com.forstkr.bulletlog.widget.data.WidgetCacheStore
import com.forstkr.bulletlog.widget.model.RapidInputParser
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.format.DateTimeFormatter

class QuickAddActivity : ComponentActivity() {

    private var hasSubmitted = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        BulletlogFirebase.ensureInitialized(this)

        val user = BulletlogFirebase.auth(this)?.currentUser
        if (user == null || !BulletlogFirebase.isEmailAllowed(user.email)) {
            startActivity(
                Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
            )
            finishNoAnim()
            return
        }

        val today = LocalDate.now()

        setContent {
            var selectedDate by remember { mutableStateOf(today) }
            var focusTrigger by remember { mutableIntStateOf(0) }

            QuickAddSheet(
                today = today,
                selectedDate = selectedDate,
                focusTrigger = focusTrigger,
                onSelectDate = { nextDate -> selectedDate = nextDate },
                onOpenDatePicker = {
                    val picker = DatePickerDialog(
                        this,
                        android.R.style.Theme_Material_Light_Dialog_Alert,
                        { _, year, month0, dayOfMonth ->
                            selectedDate = LocalDate.of(year, month0 + 1, dayOfMonth)
                        },
                        selectedDate.year,
                        selectedDate.monthValue - 1,
                        selectedDate.dayOfMonth,
                    )
                    picker.setOnDismissListener {
                        focusTrigger += 1
                    }
                    picker.show()
                },
                onDismiss = { finishNoAnim() },
                onSubmit = { targetDate, type, text, priority ->
                    if (hasSubmitted) return@QuickAddSheet
                    val targetDateKey = targetDate.format(DateTimeFormatter.ISO_LOCAL_DATE)
                    val created = BulletlogRepository.createEntryAsync(
                        context = this,
                        targetDateKey = targetDateKey,
                        type = type,
                        rawText = text,
                        priority = priority,
                    )
                    if (created) {
                        hasSubmitted = true
                        if (targetDate != today) {
                            val label = WidgetCacheStore.formatKoreanTodayHeading(targetDateKey)
                            Toast.makeText(
                                applicationContext,
                                "${label}에 추가했습니다",
                                Toast.LENGTH_SHORT,
                            ).show()
                        }
                        finishNoAnim()
                    }
                },
            )
        }
    }

    @Suppress("DEPRECATION")
    private fun finishNoAnim() {
        finish()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            overridePendingTransition(0, 0)
        }
    }
}

private val QaZinc900 = Color(0xFF18181B)
private val QaZinc700 = Color(0xFF3F3F46)
private val QaZinc500 = Color(0xFF71717A)
private val QaZinc400 = Color(0xFFA1A1AA)
private val QaZinc200 = Color(0xFFE4E4E7)
private val QaZinc100 = Color(0xFFF4F4F5)
private val QaAmber700 = Color(0xFFB45309)
private val QaAmber200 = Color(0xFFFDE68A)
private val QaAmber50 = Color(0xFFFFFBEB)

private data class TypeOption(
    val type: String,
    val symbol: String,
    val label: String,
)

private val TYPE_OPTIONS = listOf(
    TypeOption("task", "•", "할 일"),
    TypeOption("event", "○", "일정"),
    TypeOption("note", "–", "메모"),
)

@Composable
private fun QuickAddSheet(
    today: LocalDate,
    selectedDate: LocalDate,
    focusTrigger: Int,
    onSelectDate: (LocalDate) -> Unit,
    onOpenDatePicker: () -> Unit,
    onDismiss: () -> Unit,
    onSubmit: (targetDate: LocalDate, type: String, rawText: String, priority: Boolean) -> Unit,
) {
    var selectedType by remember { mutableStateOf("task") }
    var priority by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }

    val focusRequester = remember { FocusRequester() }
    val keyboardController = LocalSoftwareKeyboardController.current

    val tomorrow = remember(today) { today.plusDays(1) }
    val isToday = selectedDate == today
    val isTomorrow = selectedDate == tomorrow
    val isCustomDate = !isToday && !isTomorrow

    val selectedDateKey = remember(selectedDate) {
        selectedDate.format(DateTimeFormatter.ISO_LOCAL_DATE)
    }
    val selectedDateLabel = remember(selectedDateKey) {
        WidgetCacheStore.formatKoreanTodayHeading(selectedDateKey)
    }

    val parsedEventTime = remember(selectedType, text) {
        if (selectedType == "event") {
            RapidInputParser.parseEventTimeAndContent(text).eventTime
        } else {
            null
        }
    }

    val canSubmit = text.trim().isNotEmpty()

    val placeholder = when (selectedType) {
        "event" -> "일정 입력 (예: 14:30 치과)"
        "note" -> "메모 입력"
        else -> "할 일 입력 (. 할 일, * 중요, o 일정, - 메모)"
    }

    LaunchedEffect(focusTrigger) {
        delay(70)
        focusRequester.requestFocus()
        keyboardController?.show()
    }

    fun triggerSubmit() {
        if (text.trim().isEmpty()) return
        onSubmit(selectedDate, selectedType, text, priority)
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onDismiss,
            )
            .imePadding()
            .navigationBarsPadding()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        contentAlignment = Alignment.BottomCenter,
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                ),
            shape = RoundedCornerShape(16.dp),
            color = Color.White,
            border = BorderStroke(1.dp, QaZinc200),
            shadowElevation = 10.dp,
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            ) {
                // Row 1: Bullet type selector + priority toggle
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(QaZinc100)
                            .padding(2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TYPE_OPTIONS.forEach { option ->
                            val active = selectedType == option.type
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(if (active) Color.White else Color.Transparent)
                                    .clickable { selectedType = option.type }
                                    .padding(horizontal = 10.dp, vertical = 6.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = "${option.symbol} ${option.label}",
                                    fontSize = 12.sp,
                                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                    color = if (active) QaZinc900 else QaZinc500,
                                )
                            }
                        }
                    }

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (priority) QaAmber50 else Color.White)
                            .border(
                                width = 1.dp,
                                color = if (priority) QaAmber200 else QaZinc200,
                                shape = RoundedCornerShape(8.dp),
                            )
                            .clickable { priority = !priority }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "* 중요",
                            fontSize = 12.sp,
                            fontWeight = if (priority) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (priority) QaAmber700 else QaZinc500,
                        )
                    }
                }

                Spacer(modifier = Modifier.height(8.dp))

                // Row 2: Quick date selector (오늘 / 내일 / 날짜 선택) + selected date display
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        DateChip(
                            label = "오늘",
                            selected = isToday,
                            onClick = { onSelectDate(today) },
                        )
                        DateChip(
                            label = "내일",
                            selected = isTomorrow,
                            onClick = { onSelectDate(tomorrow) },
                        )
                        DateChip(
                            label = if (isCustomDate) {
                                "${selectedDate.monthValue}/${selectedDate.dayOfMonth} ▾"
                            } else {
                                "날짜 선택 ▾"
                            },
                            selected = isCustomDate,
                            onClick = onOpenDatePicker,
                        )
                    }

                    Text(
                        text = selectedDateLabel,
                        fontSize = 12.sp,
                        fontWeight = if (isToday) FontWeight.Normal else FontWeight.Medium,
                        color = if (isToday) QaZinc400 else QaZinc700,
                        modifier = Modifier
                            .clickable { onOpenDatePicker() }
                            .padding(vertical = 2.dp),
                    )
                }

                Spacer(modifier = Modifier.height(10.dp))

                // Row 3: Rapid text input + submit button
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .border(1.dp, QaZinc200, RoundedCornerShape(10.dp))
                        .padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .padding(vertical = 6.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (text.isEmpty()) {
                            Text(
                                text = placeholder,
                                fontSize = 15.sp,
                                color = QaZinc400,
                                maxLines = 1,
                            )
                        }
                        BasicTextField(
                            value = text,
                            onValueChange = { nextRaw ->
                                val detected = RapidInputParser.detectRapidPrefix(nextRaw)
                                if (detected.detectedType != null) {
                                    selectedType = detected.detectedType
                                    if (detected.detectedPriority) {
                                        priority = true
                                    } else if (detected.detectedType != "task") {
                                        priority = false
                                    }
                                    text = detected.remainingText
                                } else {
                                    text = nextRaw
                                }
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .focusRequester(focusRequester),
                            singleLine = true,
                            textStyle = TextStyle(
                                fontSize = 15.sp,
                                color = QaZinc900,
                            ),
                            cursorBrush = SolidColor(QaZinc900),
                            keyboardOptions = KeyboardOptions(
                                imeAction = ImeAction.Done,
                            ),
                            keyboardActions = KeyboardActions(
                                onDone = { triggerSubmit() },
                            ),
                        )
                    }

                    if (parsedEventTime != null) {
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = parsedEventTime,
                            fontSize = 12.sp,
                            color = QaZinc500,
                        )
                    }

                    Spacer(modifier = Modifier.width(6.dp))

                    Box(
                        modifier = Modifier
                            .size(width = 48.dp, height = 36.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (canSubmit) QaZinc900 else QaZinc100)
                            .clickable(enabled = canSubmit) { triggerSubmit() },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "추가",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (canSubmit) Color.White else QaZinc400,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DateChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) QaZinc900 else Color.White)
            .border(
                width = 1.dp,
                color = if (selected) QaZinc900 else QaZinc200,
                shape = RoundedCornerShape(8.dp),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 9.dp, vertical = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (selected) Color.White else QaZinc500,
        )
    }
}
