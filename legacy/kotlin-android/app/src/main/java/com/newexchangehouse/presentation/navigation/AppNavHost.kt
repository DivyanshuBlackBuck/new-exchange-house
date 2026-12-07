package com.newexchangehouse.presentation.navigation

import androidx.annotation.StringRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.navArgument
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.newexchangehouse.R
import com.newexchangehouse.core.security.Permission
import com.newexchangehouse.core.security.RolePermissions.can
import com.newexchangehouse.domain.model.Session
import com.newexchangehouse.presentation.AppUiState
import com.newexchangehouse.presentation.components.LoadingScreen
import com.newexchangehouse.presentation.screens.auth.ForgotPasswordScreen
import com.newexchangehouse.presentation.screens.auth.LoginScreen
import com.newexchangehouse.presentation.screens.auth.RegisterScreen
import com.newexchangehouse.presentation.screens.business.BusinessSetupScreen
import com.newexchangehouse.presentation.screens.business.InactiveMemberScreen
import com.newexchangehouse.presentation.screens.dashboard.DashboardScreen
import com.newexchangehouse.presentation.screens.opening.OpeningBalancesScreen
import com.newexchangehouse.presentation.screens.settings.SettingsScreen
import com.newexchangehouse.presentation.screens.team.TeamScreen

object Routes {
    const val LOGIN = "login"
    const val REGISTER = "register"
    const val FORGOT = "forgot"
    const val DASHBOARD = "dashboard"
    const val TEAM = "team"
    const val SETTINGS = "settings"
    const val OPENING = "opening"
    /** Team screen opened straight into the "invite" dialog (dashboard quick action). */
    const val TEAM_INVITE = "team?invite={invite}"
    fun teamInvite() = "team?invite=true"
}

/** Top-level switch driven by the auth/business session, so a user can never reach a screen their state doesn't allow. */
@Composable
fun AppNavHost(uiState: AppUiState) {
    AnimatedContent(
        targetState = uiState::class,
        transitionSpec = { fadeIn() togetherWith fadeOut() },
        label = "app-state",
    ) { _ ->
        when (uiState) {
            AppUiState.Loading -> LoadingScreen()
            AppUiState.SignedOut -> AuthNavHost()
            is AppUiState.NeedsBusiness -> BusinessSetupScreen()
            is AppUiState.Inactive -> InactiveMemberScreen()
            is AppUiState.Ready -> MainShell(uiState.session)
        }
    }
}

@Composable
private fun AuthNavHost() {
    val nav = rememberNavController()
    NavHost(navController = nav, startDestination = Routes.LOGIN) {
        composable(Routes.LOGIN) {
            LoginScreen(
                onRegister = { nav.navigate(Routes.REGISTER) },
                onForgotPassword = { nav.navigate(Routes.FORGOT) },
            )
        }
        composable(Routes.REGISTER) { RegisterScreen(onBack = { nav.popBackStack() }) }
        composable(Routes.FORGOT) { ForgotPasswordScreen(onBack = { nav.popBackStack() }) }
    }
}

private data class TopDestination(val route: String, @StringRes val label: Int, val icon: ImageVector)

@Composable
private fun MainShell(session: Session) {
    val nav = rememberNavController()
    val role = session.role
    val destinations = buildList {
        add(TopDestination(Routes.DASHBOARD, R.string.nav_dashboard, Icons.Outlined.Dashboard))
        if (role?.can(Permission.VIEW_MEMBERS) == true) add(TopDestination(Routes.TEAM, R.string.nav_team, Icons.Outlined.Groups))
        add(TopDestination(Routes.SETTINGS, R.string.nav_settings, Icons.Outlined.Settings))
    }
    val backStack by nav.currentBackStackEntryAsState()
    val currentDestination = backStack?.destination
    val showNav = currentDestination?.route != Routes.OPENING
    val wide = LocalConfiguration.current.screenWidthDp >= 600

    fun go(route: String) = nav.navigate(route) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }

    fun isSelected(route: String) = currentDestination?.hierarchy?.any { it.route?.substringBefore('?') == route } == true

    Scaffold(
        bottomBar = {
            if (showNav && !wide) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    destinations.forEach { d ->
                        NavigationBarItem(
                            selected = isSelected(d.route),
                            onClick = { go(d.route) },
                            icon = { Icon(d.icon, contentDescription = null) },
                            label = { Text(stringResource(d.label)) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        Row(Modifier.fillMaxSize().padding(padding)) {
            if (showNav && wide) {
                NavigationRail(containerColor = MaterialTheme.colorScheme.surface) {
                    destinations.forEach { d ->
                        NavigationRailItem(
                            selected = isSelected(d.route),
                            onClick = { go(d.route) },
                            icon = { Icon(d.icon, contentDescription = null) },
                            label = { Text(stringResource(d.label)) },
                        )
                    }
                }
            }
            MainNavGraph(nav, session, Modifier.weight(1f))
        }
    }
}

@Composable
private fun MainNavGraph(nav: NavHostController, session: Session, modifier: Modifier) {
    NavHost(navController = nav, startDestination = Routes.DASHBOARD, modifier = modifier) {
        composable(Routes.DASHBOARD) {
            DashboardScreen(
                onOpeningBalance = { nav.navigate(Routes.OPENING) },
                onInviteStaff = { nav.navigate(Routes.teamInvite()) { launchSingleTop = true } },
            )
        }
        composable(
            Routes.TEAM_INVITE,
            arguments = listOf(navArgument("invite") { type = NavType.StringType; defaultValue = "false" }),
        ) { entry ->
            TeamScreen(openInviteOnStart = entry.arguments?.getString("invite") == "true")
        }
        composable(Routes.SETTINGS) { SettingsScreen() }
        composable(Routes.OPENING) { OpeningBalancesScreen(onDone = { nav.popBackStack() }) }
    }
}
