<template>
  <div class="page">
    <AppHeader @create-message="openComposer" />

    <div class="settings-layout">

      <!-- Page title -->
      <div class="page-header">
        <h1 class="page-title">⚙️ Einstellungen</h1>
        <p class="page-sub">Verwalte deine Agenten und Präferenzen</p>
      </div>

      <!-- ─────────────── Profil (LDAP-Profiling) ─────────────── -->
      <section class="agent-card profile-agent">
        <div class="agent-header">
          <span class="agent-icon">🎓</span>
          <div>
            <div class="agent-title">Profil</div>
            <div class="agent-desc">
              Informationen, die automatisch aus deinem FH-Konto übernommen werden.
              Die Anzeige ist schreibgeschützt.
            </div>
          </div>
          <span class="profile-readonly">Nur zur Anzeige</span>
        </div>

        <div v-if="profileLoading" class="agent-loading">Lade Profil…</div>
        <p v-else-if="profileError" class="error-msg">{{ profileError }}</p>
        <div v-else-if="profile" class="profile-grid">
          <div v-for="row in profileRows" :key="row.label" class="profile-item">
            <span class="profile-label">{{ row.label }}</span>
            <span class="profile-value">{{ row.value }}</span>
          </div>
        </div>
        <div v-else class="profile-empty">Keine Profildaten vorhanden.</div>
      </section>

      <!-- ─────────────── Role Agent ─────────────── -->
      <section class="agent-card role-agent">
        <div class="agent-header">
          <span class="agent-icon">🛡️</span>
          <div>
            <div class="agent-title">Rollen Agent</div>
            <div class="agent-desc">Deine Systemrolle wird automatisch via LDAP vergeben und kann hier nicht geändert werden.</div>
          </div>
        </div>
        <div class="role-display">
          <div class="user-display-name">{{ displayName }}</div>
          <span class="role-badge" :class="roleBadgeClass">{{ userRole }}</span>
          <span class="role-hint">Vergeben durch LDAP · Nur zur Anzeige</span>
        </div>
      </section>

      <!-- ─────────────── Two-column row ─────────────── -->
      <div class="agents-row">

        <!-- Tag Agent -->
        <section class="agent-card tag-agent">
          <div class="agent-header">
            <span class="agent-icon">🏷️</span>
            <div>
              <div class="agent-title">Tag Agent</div>
              <div class="agent-desc">Verwalte deine abonnierten Tags direkt hier.</div>
            </div>
          </div>

          <div v-if="subsLoading" class="agent-loading">Lade Abonnements…</div>
          <div v-else>
            <div class="tag-list">
              <div
                v-for="tag in subscribedTags"
                :key="tag.id"
                class="tag-row"
              >
                <span class="tag-info">
                  <span class="tag-name"># {{ tag.name }}</span>
                  <span v-if="hasSubscriberCount(tag)" class="tag-subs">
                    · {{ subscriberLabel(tag.subscriberCount) }}
                  </span>
                </span>
                <button class="remove-btn" @click="removeSub(tag)" :disabled="removing === tag.id">
                  <span v-if="removing === tag.id">…</span>
                  <span v-else>✕</span>
                </button>
              </div>
              <div v-if="subscribedTags.length === 0" class="tag-empty">
                Noch keine Tags abonniert.
              </div>
            </div>

            <!-- Add tag -->
            <div class="add-tag-row">
              <select v-model="selectedNewTag" class="tag-select">
                <option value="">+ Tag hinzufügen…</option>
                <option
                  v-for="tag in availableTags"
                  :key="tag.id"
                  :value="tag.id"
                >
                  # {{ tag.name }}{{ hasSubscriberCount(tag) ? ` · ${subscriberLabel(tag.subscriberCount)}` : '' }}
                </option>
              </select>
              <button
                class="add-btn"
                :disabled="!selectedNewTag || adding"
                @click="addSub"
              >
                {{ adding ? '…' : 'Hinzufügen' }}
              </button>
            </div>

            <p v-if="subError" class="error-msg">{{ subError }}</p>
          </div>
        </section>

        <!-- Publish Agent -->
        <section class="agent-card publish-agent">
          <div class="agent-header">
            <span class="agent-icon">📢</span>
            <div>
              <div class="agent-title">Publish Agent</div>
              <div class="agent-desc">Vorschläge beim Verfassen von Nachrichten.</div>
            </div>
          </div>

          <div class="toggle-row">
            <div>
              <div class="toggle-label">Auto-Tagging Vorschläge</div>
              <div class="toggle-sublabel">
                Schlägt passende bestehende (inkl. Abonnentenzahl) und neue Tags vor, während du Titel und Text schreibst.
              </div>
            </div>
            <button
              class="toggle-switch"
              :class="{ on: publishAgent.autoTagging }"
              @click="toggleAutoTagging"
            >
              <span class="toggle-knob" />
            </button>
          </div>

          <div class="agent-status">
            <span class="status-badge" :class="{ active: publishAgent.autoTagging }">
              {{ publishAgent.autoTagging ? 'Aktiv' : 'Aus' }}
            </span>
            <span v-if="publishAgent.autoTagging">
              Die Vorschläge erscheinen im Publish-Formular, sobald du Titel oder Text eingibst.
            </span>
            <span v-else>
              Keine automatischen Vorschläge – die manuelle Topic-Auswahl funktioniert weiterhin.
            </span>
          </div>
        </section>
      </div>

      <!-- Message Agent -->
      <section class="agent-card message-agent">
        <div class="agent-header">
          <span class="agent-icon">🤖</span>
          <div>
            <div class="agent-title">Message Agent</div>
            <div class="agent-desc">KI-Funktionen für einzelne Nachrichten im Feed.</div>
          </div>
        </div>

        <div class="message-agent-grid">
          <div class="toggle-row">
            <div>
              <div class="toggle-label">Nachrichten zusammenfassen</div>
              <div class="toggle-sublabel">Zeigt eine KI-generierte Kurzzusammenfassung unterhalb jeder Nachricht an.</div>
            </div>
            <button
              class="toggle-switch"
              :class="{ on: messageAgent.summarize }"
              @click="toggleMessageSummaries"
            >
              <span class="toggle-knob" />
            </button>
          </div>

          <div class="toggle-row">
            <div>
              <div class="toggle-label">Ähnliche Nachrichten anzeigen</div>
              <div class="toggle-sublabel">Zeigt semantisch ähnliche Nachrichten am Ende jedes Posts an.</div>
            </div>
            <button
              class="toggle-switch"
              :class="{ on: messageAgent.similarMessages }"
              @click="messageAgent.similarMessages = !messageAgent.similarMessages"
            >
              <span class="toggle-knob" />
            </button>
          </div>
        </div>

        <div class="llm-settings">
          <label for="llm-provider" class="toggle-label">KI-Anbieter</label>
          <select id="llm-provider" v-model="llmProvider" class="tag-select" @change="loadLlmModels()">
            <option v-for="provider in llmProviders" :key="provider.id" :value="provider.id">
              {{ provider.name }}{{ provider.configured ? '' : ' · API-Key fehlt' }}
            </option>
          </select>

          <label for="llm-model" class="toggle-label">Verfügbares Modell</label>
          <select id="llm-model" v-model="llmModel" class="tag-select" :disabled="llmLoading || !llmModels.length" @change="llmSaved = false">
            <option value="" disabled>{{ llmLoading ? 'Lade Modelle…' : 'Modell auswählen' }}</option>
            <option v-for="model in llmModels" :key="model.id" :value="model.id">{{ model.name }}</option>
          </select>
          <p class="toggle-sublabel">
            API-Keys werden ausschließlich auf dem Server über OPENAI_API_KEY, ANTHROPIC_API_KEY und GROQ_API_KEY konfiguriert.
            Die Modellliste wird beim gewählten Anbieter abgerufen.
          </p>
          <div class="llm-actions">
            <button class="add-btn" :disabled="llmLoading || !llmProvider" @click="loadLlmModels()">Modelle aktualisieren</button>
            <button class="add-btn" :disabled="llmLoading || !llmModel" @click="saveLlmSettings">Auswahl speichern</button>
          </div>
          <p v-if="llmError" class="error-msg" role="alert">{{ llmError }}</p>
          <p v-if="llmSaved" class="agent-status" role="status">Gespeichert. Neue Zusammenfassungen verwenden diesen Anbieter und dieses Modell.</p>
        </div>

        <div class="coming-soon">
          <span class="cs-badge">Hinweis</span>
          Zusammenfassungen werden automatisch im Feed angezeigt. Ähnliche Nachrichten sind noch in Entwicklung.
        </div>
      </section>

    </div>
  </div>
</template>

<script>
import AppHeader from '../components/AppHeader.vue';
import { useSubscriptions } from '../composables/useSubscriptions';
import { getTags } from '../services/tagsService';
import { getMyProfile } from '../services/profileService';
import { isAutoTaggingEnabled, setAutoTaggingEnabled } from '../services/agentSettings';
import { userStore } from '../store/user';
import { getLlmProviders, getLlmModels, getLlmSelection, setLlmSelection } from '../services/llmSettings';

const SUMMARIZE_MESSAGES_STORAGE_KEY = 'newscenter_summarize_messages';

export default {
  name: 'SettingsView',
  components: { AppHeader },

  setup() {
    const { subscriptions, loading, load, addSubscription, removeSubscription } = useSubscriptions();
    return {
      subscribedTags: subscriptions,
      subsLoading: loading,
      loadSubscriptions: load,
      addSubscription,
      removeSubscription,
    };
  },

  data() {
    return {
      profile: null,
      profileLoading: true,
      profileError: null,
      allTags: [],
      subError: null,
      selectedNewTag: '',
      adding: false,
      removing: null,
      llmProviders: [],
      llmProvider: '',
      llmModels: [],
      llmModel: '',
      llmLoading: true,
      llmError: null,
      llmSaved: false,
      llmRequestId: 0,
      publishAgent: { autoTagging: isAutoTaggingEnabled() },
      messageAgent: {
        summarize: localStorage.getItem(SUMMARIZE_MESSAGES_STORAGE_KEY) === 'true',
        similarMessages: false,
      },
    };
  },

  computed: {
    userRole() {
      return userStore.user?.role ?? 'UNBEKANNT';
    },
    displayName() {
      return userStore.user?.displayName || 'Nicht verfügbar';
    },
    roleBadgeClass() {
      const map = { STUDENT: 'role-student', EMPLOYEE: 'role-employee', EXTERNAL: 'role-external', ADMIN: 'role-admin' };
      return map[this.userRole] ?? 'role-default';
    },
    availableTags() {
      const subscribedIds = new Set(this.subscribedTags.map(t => t.id));
      return this.allTags.filter(t => !subscribedIds.has(t.id));
    },
    // Nur Felder mit Wert anzeigen; Mitarbeitende sehen statt Studieninfos
    // ihre Organisationsdaten aus dem LDAP (nur Anzeige, ungetestet).
    profileRows() {
      const p = this.profile;
      if (!p) return [];
      const isEmployee = p.role === 'EMPLOYEE';
      const roleLabels = { STUDENT: 'Studierende/r', EMPLOYEE: 'Mitarbeiter/in', EXTERNAL: 'Extern' };
      const ldap = (key, exclude = []) =>
        (p.ldapAttributes?.[key] || []).filter((v) => !exclude.includes(v)).join(', ');

      const rows = [
        { label: 'Name', value: p.displayName },
        { label: 'E-Mail', value: p.email },
        { label: 'Rolle', value: roleLabels[p.role] || p.role },
      ];
      if (isEmployee) {
        rows.push(
          { label: 'Department', value: ldap('department') || ldap('departmentNumber') || ldap('ou', ['People']) },
          { label: 'Funktion', value: ldap('title') },
          { label: 'Organisation', value: ldap('o') },
        );
      } else if (p.role === 'STUDENT') {
        rows.push(
          { label: p.degree === 'Lehrgang' ? 'Lehrgang' : 'Studium', value: p.studyProgram },
          { label: p.degree === 'Lehrgang' ? 'Studienart' : 'Abschluss', value: p.degree },
          { label: 'Fakultät', value: p.facultyName },
          { label: 'Semester', value: p.currentSemester ? `${p.currentSemester}. Semester` : null },
          { label: 'Verband', value: p.verband },
          { label: 'Gruppe', value: p.group },
        );
      }
      return rows.filter((row) => row.value !== null && row.value !== undefined && row.value !== '');
    },
  },

  async mounted() {
    this.loadProfile();
    this.loadLlmSettings();
    await Promise.all([
      this.loadSubscriptions().catch(() => { this.subError = 'Abonnements konnten nicht geladen werden.'; }),
      this.loadAllTags(),
    ]);
  },

  methods: {
    async loadLlmSettings() {
      try {
        const { providers, defaultProvider } = await getLlmProviders();
        this.llmProviders = providers;
        const saved = getLlmSelection();
        this.llmProvider = providers.some(provider => provider.id === saved?.provider) ? saved.provider : defaultProvider;
        await this.loadLlmModels(saved?.provider === this.llmProvider ? saved.model : null);
      } catch {
        this.llmError = 'KI-Anbieter konnten nicht geladen werden.';
        this.llmLoading = false;
      }
    },

    async loadLlmModels(preferredModel = this.llmModel) {
      const requestId = ++this.llmRequestId;
      this.llmLoading = true;
      this.llmError = null;
      this.llmSaved = false;
      this.llmModels = [];
      this.llmModel = '';
      try {
        const { models, defaultModel } = await getLlmModels(this.llmProvider);
        if (requestId !== this.llmRequestId) return;
        this.llmModels = models;
        this.llmModel = models.some(model => model.id === preferredModel) ? preferredModel : defaultModel || '';
        if (!models.length) this.llmError = 'Bei diesem Anbieter sind keine Modelle für Zusammenfassungen verfügbar.';
      } catch (err) {
        if (requestId === this.llmRequestId)
          this.llmError = err?.response?.data?.error || 'KI-Modelle konnten nicht geladen werden.';
      } finally {
        if (requestId === this.llmRequestId) this.llmLoading = false;
      }
    },

    saveLlmSettings() {
      if (!this.llmModels.some(model => model.id === this.llmModel)) return;
      try {
        setLlmSelection({ provider: this.llmProvider, model: this.llmModel });
        this.llmSaved = true;
        this.llmError = null;
      } catch {
        this.llmError = 'Die KI-Auswahl konnte in diesem Browser nicht gespeichert werden.';
      }
    },

    openComposer() {
      this.$router.push({ path: "/feed", query: { compose: "1" } });
    },

    async loadProfile() {
      this.profileLoading = true;
      this.profileError = null;
      try {
        this.profile = await getMyProfile();
        userStore.updateFromProfile(this.profile);
      } catch (err) {
        this.profile = null;
        this.profileError =
          err?.response?.status === 401
            ? 'Nicht angemeldet – bitte erneut einloggen.'
            : 'Profil konnte nicht geladen werden.';
      } finally {
        this.profileLoading = false;
      }
    },

    async loadAllTags() {
      try { this.allTags = await getTags(); } catch (e) { /* tags unavailable */ }
    },

    toggleMessageSummaries() {
      this.messageAgent.summarize = !this.messageAgent.summarize;
      localStorage.setItem(SUMMARIZE_MESSAGES_STORAGE_KEY, String(this.messageAgent.summarize));
    },

    toggleAutoTagging() {
      this.publishAgent.autoTagging = !this.publishAgent.autoTagging;
      setAutoTaggingEnabled(this.publishAgent.autoTagging);
    },

    hasSubscriberCount(tag) {
      return typeof tag?.subscriberCount === 'number';
    },

    subscriberLabel(count) {
      const value = Number(count) || 0;
      return `${value} Sub${value === 1 ? '' : 's'}`;
    },

    async addSub() {
      if (!this.selectedNewTag) return;
      this.adding = true;
      this.subError = null;
      try {
        await this.addSubscription(this.selectedNewTag);
        this.selectedNewTag = '';
      } catch {
        this.subError = 'Hinzufügen fehlgeschlagen.';
      } finally {
        this.adding = false;
      }
    },

    async removeSub(tag) {
      this.removing = tag.id;
      this.subError = null;
      try {
        await this.removeSubscription(tag.id);
      } catch {
        this.subError = 'Entfernen fehlgeschlagen.';
      } finally {
        this.removing = null;
      }
    },
  },
};
</script>

<style scoped src="../styles/SettingsView.css"></style>
