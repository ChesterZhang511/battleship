@echo off
chcp 65001 >nul
title 海战大乱斗 · 1v1 对战服务
cd /d "%~dp0"

set "PY="
rem ① 优先用文件夹内置的便携 Python（runtime\python.exe）——目标机什么都不用装
if exist "runtime\python.exe" set "PY=runtime\python.exe"
rem ② 没有内置 → 找系统 Python（py 启动器优先，其次 PATH 上的 python）
if not defined PY (
  py -3 --version >nul 2>&1 && set "PY=py -3"
)
if not defined PY (
  python --version >nul 2>&1 && set "PY=python"
)
rem ③ 都没有 → 清晰指引（内置包缺失 + 官方安装地址）
if not defined PY (
  echo [X] 没有找到可用的 Python，无法启动对战服务。
  echo.
  echo     若这是发给别人的完整包：runtime\ 文件夹应已内置便携 Python，
  echo     请确认 runtime\python.exe 存在且文件夹完整。
  echo.
  echo     或自行安装 Python：https://www.python.org/downloads/
  echo     （安装时勾选 Add python.exe to PATH）
  echo.
  pause
  exit /b 1
)

echo 正在启动 1v1 对战服务（%PY%）...
echo 服务就绪后会自动打开游戏首页（选人机或 1v1 均可）
rem 等 2 秒服务就绪后自动开浏览器（打开首页；想跳过首页直接建房可改成 ?host=1）
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start "" http://127.0.0.1:8080/"
%PY% server.py
echo 服务已停止。
pause
