<script setup lang="ts">
import { categories, type Category } from "../../config";

function openCategory(category: Category) {
  uni.navigateTo({ url: `/pages/list/list?category=${category}` });
}
</script>

<template>
  <view class="page home">
    <view class="hero">
      <text class="eyebrow">个人资料管理</text>
      <text class="title">安心保存重要信息</text>
      <text class="subtitle">数据保存在你自己的电脑中</text>
    </view>
    <view class="category-list">
      <view
        v-for="(category, key) in categories"
        :key="key"
        class="category-card card"
        @click="openCategory(key as Category)"
      >
        <view class="category-icon" :style="{ backgroundColor: category.color }">{{ category.icon }}</view>
        <view class="category-content">
          <text class="category-name">{{ category.name }}</text>
          <text class="category-description">{{ category.description }}</text>
        </view>
        <text class="arrow">›</text>
      </view>
    </view>
    <view class="notice">当前为无登录 MVP，请仅在可信电脑和网络中运行，不要直接暴露到公网。</view>
  </view>
</template>

<style scoped>
.home { padding-top: 60rpx; }
.hero { display: flex; flex-direction: column; margin: 20rpx 8rpx 52rpx; }
.eyebrow { color: #2563eb; font-size: 26rpx; font-weight: 600; margin-bottom: 14rpx; }
.title { font-size: 50rpx; font-weight: 700; color: #0f172a; }
.subtitle { color: #64748b; font-size: 28rpx; margin-top: 18rpx; }
.category-list { display: flex; flex-direction: column; gap: 24rpx; }
.category-card { display: flex; align-items: center; }
.category-icon { width: 88rpx; height: 88rpx; border-radius: 24rpx; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 34rpx; font-weight: 700; }
.category-content { display: flex; flex: 1; flex-direction: column; margin-left: 26rpx; }
.category-name { font-size: 32rpx; font-weight: 650; color: #0f172a; }
.category-description { color: #64748b; font-size: 25rpx; margin-top: 8rpx; }
.arrow { color: #94a3b8; font-size: 50rpx; }
.notice { margin-top: 44rpx; color: #92400e; background: #fffbeb; border: 1px solid #fde68a; padding: 24rpx; border-radius: 18rpx; font-size: 24rpx; line-height: 1.6; }
</style>

