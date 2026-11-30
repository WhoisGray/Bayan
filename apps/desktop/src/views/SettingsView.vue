<script setup lang="ts">
import { t } from '../i18n'
import { persianFonts, settings } from '../store'
</script>

<template>
  <div class="view">
    <header class="view-head"><h1>{{ t('settings_title') }}</h1><p>{{ t('settings_intro') }}</p></header>
    <section class="panel pad stack">
      <div class="setting">
        <div><h2>{{ t('settings_ui_language') }}</h2><p class="hint">{{ t('settings_ui_language_note') }}</p></div>
        <div class="segmented" role="radiogroup" :aria-label="t('settings_ui_language')">
          <button type="button" role="radio" :aria-checked="settings.locale === 'fa'" :class="{ on: settings.locale === 'fa' }" @click="settings.locale = 'fa'">فارسی</button>
          <button type="button" role="radio" :aria-checked="settings.locale === 'en'" :class="{ on: settings.locale === 'en' }" @click="settings.locale = 'en'">English</button>
        </div>
      </div>

      <div class="setting column">
        <div><h2>{{ t('settings_font') }}</h2><p class="hint">{{ t('settings_font_note') }}</p></div>
        <div class="font-grid" role="radiogroup" :aria-label="t('settings_font')">
          <button v-for="font in persianFonts" :key="font.id" type="button" role="radio" class="font-card" :class="{ on: settings.persianFont === font.id }" :aria-checked="settings.persianFont === font.id" @click="settings.persianFont = font.id">
            <span class="font-sample" dir="rtl" :style="{ fontFamily: `'${font.family}'` }">سلام دنیا ۱۲۳</span>
            <span class="font-name">{{ font.label[settings.locale] }}</span>
          </button>
        </div>
      </div>

      <div class="setting">
        <div><h2>{{ t('settings_size') }}</h2></div>
        <label class="range"><input v-model.number="settings.fontSize" type="range" min="14" max="32" step="1" :aria-label="t('settings_size')"><span class="mono" dir="ltr">{{ settings.fontSize }}px</span></label>
      </div>

      <div class="setting column">
        <div><h2>{{ t('settings_preview') }}</h2><p class="hint">{{ t('settings_auto_detect') }}</p></div>
        <div class="preview" :style="{ fontSize: settings.fontSize + 'px' }">
          <p class="seg-text fa" dir="rtl" lang="fa">{{ t('preview_fa') }}</p>
          <p class="seg-text en" dir="ltr" lang="en">{{ t('preview_en') }}</p>
        </div>
      </div>
    </section>
  </div>
</template>
