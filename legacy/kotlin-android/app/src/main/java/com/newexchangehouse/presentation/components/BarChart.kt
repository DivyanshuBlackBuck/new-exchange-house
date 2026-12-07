package com.newexchangehouse.presentation.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.newexchangehouse.presentation.theme.Spacing

data class BarGroup(val label: String, val first: Long, val second: Long)

/**
 * Lightweight grouped bar chart drawn on a Canvas (no chart library: smaller APK, no extra
 * dependency). Values are paise (Long) — scaled to pixels only for drawing.
 */
@Composable
fun GroupedBarChart(
    groups: List<BarGroup>,
    firstColor: Color,
    secondColor: Color,
    firstLabel: String,
    secondLabel: String,
    description: String,
    modifier: Modifier = Modifier,
) {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(groups) {
        progress.snapTo(0f)
        progress.animateTo(1f, tween(durationMillis = 450))
    }
    val max = (groups.maxOfOrNull { maxOf(it.first, it.second) } ?: 0L).coerceAtLeast(1L)
    val gridColor = MaterialTheme.colorScheme.outlineVariant
    val labelEvery = when {
        groups.size <= 8 -> 1
        groups.size <= 16 -> 2
        else -> 5
    }
    Column(modifier.semantics(mergeDescendants = true) { contentDescription = description }) {
        Canvas(Modifier.fillMaxWidth().height(160.dp)) {
            val dash = PathEffect.dashPathEffect(floatArrayOf(8f, 8f))
            for (i in 0..3) {
                val y = size.height * i / 3f
                drawLine(gridColor, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f, pathEffect = dash)
            }
            if (groups.isEmpty()) return@Canvas
            val slot = size.width / groups.size
            val barWidth = (slot * 0.32f).coerceAtMost(28f)
            val gap = barWidth * 0.2f
            groups.forEachIndexed { i, g ->
                val centerX = slot * i + slot / 2f
                val h1 = size.height * (g.first.toFloat() / max) * progress.value
                val h2 = size.height * (g.second.toFloat() / max) * progress.value
                drawRoundRect(
                    color = firstColor,
                    topLeft = Offset(centerX - barWidth - gap / 2, size.height - h1),
                    size = Size(barWidth, h1),
                    cornerRadius = CornerRadius(6f, 6f),
                )
                drawRoundRect(
                    color = secondColor,
                    topLeft = Offset(centerX + gap / 2, size.height - h2),
                    size = Size(barWidth, h2),
                    cornerRadius = CornerRadius(6f, 6f),
                )
            }
        }
        Row(Modifier.fillMaxWidth()) {
            groups.forEachIndexed { i, g ->
                Text(
                    if (i % labelEvery == 0) g.label else "",
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                )
            }
        }
        Spacer(Modifier.height(Spacing.sm))
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.lg), verticalAlignment = Alignment.CenterVertically) {
            LegendDot(firstColor, firstLabel)
            LegendDot(secondColor, secondLabel)
        }
    }
}

@Composable
private fun LegendDot(color: Color, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).background(color, MaterialTheme.shapes.extraSmall))
        Spacer(Modifier.width(Spacing.xs))
        Text(label, style = MaterialTheme.typography.labelMedium)
    }
}
