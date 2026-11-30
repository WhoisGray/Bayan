<script setup lang="ts">
import { t, formatNumber } from '../i18n'
import { ffmpeg, runtime } from '../store'
</script>

<template>
  <div class="view">
    <header class="view-head"><h1>{{ t('about_title') }}</h1><p>{{ t('about_body') }}</p></header>
    <section class="panel pad">
      <dl class="facts">
        <template v-if="runtime"><dt>{{ t('about_os') }}</dt><dd class="mono" dir="ltr">{{ runtime.os }}</dd><dt>{{ t('about_arch') }}</dt><dd class="mono" dir="ltr">{{ runtime.architecture }}</dd><dt>{{ t('about_cores') }}</dt><dd>{{ formatNumber(runtime.logicalCores) }}</dd></template>
        <dt>{{ t('about_ffmpeg') }}</dt><dd class="mono" dir="ltr">{{ ffmpeg?.available ? ffmpeg.version : '—' }}</dd>
        <dt>{{ t('about_fonts') }}</dt><dd>{{ t('about_fonts_value') }}</dd>
      </dl>
    </section>
  </div>
</template>
