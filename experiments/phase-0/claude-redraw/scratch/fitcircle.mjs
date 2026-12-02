// least-squares circle through hand-read edge points: node scratch/fitcircle.mjs "x,y x,y ..."
const P = process.argv[2].trim().split(/\s+/).map((s) => s.split(',').map(Number));
let A=[[0,0,0],[0,0,0],[0,0,0]],b=[0,0,0];
for(const [x,y] of P){const r=[x,y,1],z=-(x*x+y*y);for(let i=0;i<3;i++){b[i]+=r[i]*z;for(let j=0;j<3;j++)A[i][j]+=r[i]*r[j];}}
A=A.map((r,i)=>[...r,b[i]]);for(let i=0;i<3;i++){let m=i;for(let k=i+1;k<3;k++)if(Math.abs(A[k][i])>Math.abs(A[m][i]))m=k;[A[i],A[m]]=[A[m],A[i]];for(let k=i+1;k<3;k++){const f=A[k][i]/A[i][i];for(let j=i;j<=3;j++)A[k][j]-=f*A[i][j];}}
const x=[0,0,0];for(let i=2;i>=0;i--){let s=A[i][3];for(let j=i+1;j<3;j++)s-=A[i][j]*x[j];x[i]=s/A[i][i];}
const cx=-x[0]/2,cy=-x[1]/2,r=Math.sqrt(cx*cx+cy*cy-x[2]);
console.log('center', cx.toFixed(1), cy.toFixed(1), 'r', r.toFixed(1));
console.log(P.map(([px,py])=>(Math.hypot(px-cx,py-cy)-r).toFixed(1)).join(' '));
