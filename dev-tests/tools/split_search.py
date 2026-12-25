import re,sys
p='views/tube/search.ejs'
s=open(p,encoding='utf-8').read()
a=s.index('            <% res.results.forEach(video => { %>')
b=s.index('        </div>\n        \n        <% if (page < 10) { %>')
cards=s[a:b]
cards=cards.replace('<% res.results.forEach(video => { %>','<% results.forEach(video => { %>',1)
cards='\n'.join(l[8:] if l.startswith('        ') else l for l in cards.split('\n'))
cards=cards.replace('<div class="result-item bg-gray-800 p-4 rounded-lg shadow hover:bg-gray-700 transition duration-200">','<div class="result-item bg-gray-800 p-4 rounded-lg shadow hover:bg-gray-700 transition duration-200" data-kind="video" data-key="Video:<%= video.id %>">',1)
cards,n1=re.subn(r'<div class="result-item bg-gray-600 p-4 rounded">(\s*<a href="/wkt/p/)',r'<div class="result-item bg-gray-600 p-4 rounded" data-kind="playlist" data-key="Playlist:<%= video.id %>">\1',cards,count=1)
cards,n2=re.subn(r'<div class="result-item bg-gray-600 p-4 rounded">(\s*<a href="/wkt/c/)',r'<div class="result-item bg-gray-600 p-4 rounded" data-kind="channel" data-key="Channel:<%= video.author.id %>">\1',cards,count=1)
assert cards.count('data-key=')==3,(cards.count('data-key='),n1,n2)
head='<%# 検索結果のカード一覧。最初のページ(search.ejs)と、「もっと読み込む」で追加する分(/wkt/back/search/more)が、同じ部品を使う。\n    results: 表示する検索結果の配列 %>\n'
open('views/tube/search-cards.ejs','w',encoding='utf-8').write(head+cards.rstrip()+'\n')
s=s[:a]+"            <%- include('search-cards', { results: res.results }) %>\n"+s[b:]
s=s.replace('<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">','<div id="searchGrid" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">',1)
old=s[s.index('        <% if (page < 10) { %>'):s.index('    </div>\n  \n<script>')]
new=open(sys.argv[1],encoding='utf-8').read()
s=s.replace(old,new)
a=s.index('<script>\nwindow.addEventListener("load"')
b=s.index('</body>')
s=s[:a]+open(sys.argv[2],encoding='utf-8').read()+s[b:]
open(p,'w',encoding='utf-8').write(s)
print('ok')
