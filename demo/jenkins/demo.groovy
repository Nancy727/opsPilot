// Prepares a local Jenkins: one account, one API token made on this computer, and one job. Core Jenkins only, no plugins.
import hudson.model.*
import hudson.security.*
import hudson.tasks.Shell
import jenkins.install.InstallState
import jenkins.model.Jenkins
import jenkins.security.ApiTokenProperty
def j = Jenkins.get(), token = System.getenv('DEMO_JENKINS_TOKEN')
if (!(j.securityRealm instanceof HudsonPrivateSecurityRealm)) {
  def realm = new HudsonPrivateSecurityRealm(false); realm.createAccount('demo', System.getenv('DEMO_PASSWORD')); j.setSecurityRealm(realm)
  def rule = new FullControlOnceLoggedInAuthorizationStrategy(); rule.setAllowAnonymousRead(false); j.setAuthorizationStrategy(rule)
}
def u = User.getById('demo', true), p = u.getProperty(ApiTokenProperty); if (!p) { p = new ApiTokenProperty(); u.addProperty(p) }
if (!p.tokenStore.tokenListSortedByName.any { it.name == 'opspilot' }) { p.tokenStore.addFixedNewToken('opspilot', token); u.save() }
j.setInstallState(InstallState.INITIAL_SETUP_COMPLETED); j.setNumExecutors(1); j.save()
if (!j.getItem('demo-shop')) {
  def job = j.createProject(FreeStyleProject, 'demo-shop'); job.setDescription('Runs the demo shop tests.')
  job.buildersList.add(new Shell('set -e\nrm -rf work\ncp -r "${DEMO_DATA:-/data}/src" work\ncd work\nnode --version\nnode --test')); job.save(); job.scheduleBuild2(20)
}
